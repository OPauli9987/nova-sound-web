import { pool } from '../config/db.js';
import { registrarAuditoria } from '../utils/auditoria.js';

export class EmbarquesRepository {
  async getAll() {
    const query = `
      SELECT e.*, 
             p.folio as folio_pedido,
             c.nombre_cliente, 
             t.nombre as transportista_nombre, 
             t.rfc as transportista_rfc, 
             t.telefono as transportista_telefono,
             u.nombre_completo as usuario_creo_nombre,
             u_conf.nombre_completo as usuario_confirmo_nombre,
             COUNT(ec.id) FILTER (WHERE ec.fecha_retiro IS NULL)::int as total_cajas,
             COUNT(ec.id) FILTER (WHERE ec.fecha_retiro IS NULL) as total_cajas_cargadas,
             COALESCE(ARRAY_AGG(ec.id_caja) FILTER (WHERE ec.fecha_retiro IS NULL AND ec.id_caja IS NOT NULL), '{}') as cajas,
             COALESCE(ep.total_piezas, 0)::int as total_piezas
      FROM embarque e
      LEFT JOIN pedido p ON e.id_pedido = p.id
      LEFT JOIN clientes c ON e.id_cliente = c.id
      LEFT JOIN transportista t ON e.id_transportista = t.id
      LEFT JOIN usuarios u ON e.id_usuario_creo = u.id
      LEFT JOIN usuarios u_conf ON e.id_usuario_confirmo = u_conf.id
      LEFT JOIN embarque_caja ec ON e.id = ec.id_embarque AND ec.fecha_retiro IS NULL
      LEFT JOIN (
        SELECT ec_sub.id_embarque, COUNT(dc_sub.id)::int as total_piezas
        FROM embarque_caja ec_sub
        JOIN detalle_caja dc_sub ON ec_sub.id_caja = dc_sub.id_caja AND dc_sub.activo = TRUE
        WHERE ec_sub.fecha_retiro IS NULL
        GROUP BY ec_sub.id_embarque
      ) ep ON e.id = ep.id_embarque
      GROUP BY e.id, p.folio, c.nombre_cliente, t.nombre, t.rfc, t.telefono, u.nombre_completo, u_conf.nombre_completo, ep.total_piezas
      ORDER BY e.id DESC;
    `;
    const res = await pool.query(query);
    return res.rows;
  }

  async getById(id: number) {
    const query = `
      SELECT e.*, 
             p.folio as folio_pedido,
             c.nombre_cliente, 
             t.nombre as transportista_nombre
      FROM embarque e
      LEFT JOIN pedido p ON e.id_pedido = p.id
      LEFT JOIN clientes c ON e.id_cliente = c.id
      LEFT JOIN transportista t ON e.id_transportista = t.id
      WHERE e.id = $1;
    `;
    const res = await pool.query(query, [id]);
    return res.rows[0] || null;
  }

  // RF-21: pedido por id o por folio (sin crear pedidos nuevos)
  async findPedido(idOFolio: number | string) {
    const raw = String(idOFolio).trim();
    const res = /^\d+$/.test(raw)
      ? await pool.query('SELECT id, folio, id_cliente FROM pedido WHERE id = $1', [Number(raw)])
      : await pool.query('SELECT id, folio, id_cliente FROM pedido WHERE UPPER(folio) = UPPER($1) LIMIT 1', [raw]);
    return res.rows[0] || null;
  }

  async existeReferencia(referencia: string) {
    const res = await pool.query('SELECT 1 FROM embarque WHERE UPPER(referencia_embarque) = UPPER($1)', [referencia.trim()]);
    return res.rows.length > 0;
  }

  // F-10: embarque en el que la caja está cargada actualmente (si lo hay)
  async embarqueActivoDeCaja(idCaja: number) {
    const res = await pool.query(
      `SELECT e.id, e.referencia_embarque, e.estado
       FROM embarque_caja ec JOIN embarque e ON e.id = ec.id_embarque
       WHERE ec.id_caja = $1 AND ec.fecha_retiro IS NULL
       LIMIT 1`,
      [idCaja]
    );
    return res.rows[0] || null;
  }

  // RF-22: editar transportista, fecha programada y observaciones (pedido y cliente no cambian)
  async actualizar(
    id: number,
    cambios: { id_transportista?: number; fecha_programada?: string; observaciones?: string },
    idUsuario: number
  ) {
    const prev = await this.getById(id);
    const res = await pool.query(
      `UPDATE embarque
       SET id_transportista = COALESCE($1, id_transportista),
           fecha_programada = COALESCE($2::date, fecha_programada),
           observaciones = COALESCE($3, observaciones)
       WHERE id = $4
       RETURNING *;`,
      [cambios.id_transportista ?? null, cambios.fecha_programada ?? null, cambios.observaciones ?? null, id]
    );
    const actualizado = res.rows[0];
    const antes = {
      id_transportista: prev?.id_transportista,
      fecha_programada: prev?.fecha_programada,
      observaciones: prev?.observaciones,
    };

    // RNF-03: Registrar en embarque_historial
    await pool.query(
      `INSERT INTO embarque_historial (id_embarque, operacion, estado_anterior, estado_nuevo, id_usuario, detalle)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [id, 'Edición de embarque', prev?.estado, actualizado.estado, idUsuario, `Cambios: ${JSON.stringify(cambios)}`]
    );

    // RN-12 / BD-15: Registrar en bitácora unificada
    await registrarAuditoria(pool, {
      id_usuario: idUsuario,
      modulo: 'Embarques',
      accion: `Edición de embarque ${actualizado.referencia_embarque}`,
      entidad: 'embarque',
      id_registro: id,
      antes: JSON.stringify(antes),
      despues: JSON.stringify(cambios),
      motivo: 'Actualización de datos del embarque',
    });

    return actualizado;
  }

  async create(data: {
    referencia_embarque?: string;
    id_pedido: number;
    folio_pedido?: string;
    id_cliente: number;
    id_transportista: number;
    fecha_programada: string;
    observaciones?: string;
    id_usuario_creo: number;
  }) {
    let referencia = data.referencia_embarque ? String(data.referencia_embarque).trim() : '';
    if (!referencia) {
      const refRes = await pool.query('SELECT id FROM embarque ORDER BY id DESC LIMIT 1;');
      const nextId = refRes.rows.length > 0 ? Number(refRes.rows[0].id) + 1 : 1;
      referencia = `EMB-2026-${String(nextId).padStart(3, '0')}`;
    }

    const rawFecha = String(data.fecha_programada || new Date().toISOString()).trim();
    const fechaProgramada = /^\d{4}-\d{2}-\d{2}/.test(rawFecha)
      ? rawFecha.slice(0, 10)
      : new Date().toISOString().slice(0, 10);

    const query = `
      INSERT INTO embarque (
        referencia_embarque, id_pedido, id_cliente, id_transportista,
        fecha_programada, estado, observaciones, id_usuario_creo
      )
      VALUES ($1, $2, $3, $4, $5, 'Programado', $6, $7)
      RETURNING *;
    `;
    const res = await pool.query(query, [
      referencia,
      data.id_pedido,
      data.id_cliente,
      data.id_transportista,
      fechaProgramada,
      data.observaciones || 'Embarque regular',
      data.id_usuario_creo,
    ]);
    const nuevo = res.rows[0];

    // RNF-03: Registrar en embarque_historial
    await pool.query(
      `INSERT INTO embarque_historial (id_embarque, operacion, estado_anterior, estado_nuevo, id_usuario, detalle)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [nuevo.id, 'Programación de embarque', null, 'Programado', data.id_usuario_creo, `Embarque ${nuevo.referencia_embarque} creado`]
    );

    // RN-12 / BD-15: Registrar en bitácora unificada
    await registrarAuditoria(pool, {
      id_usuario: data.id_usuario_creo,
      modulo: 'Embarques',
      accion: `Creación de embarque ${nuevo.referencia_embarque}`,
      entidad: 'embarque',
      id_registro: nuevo.id,
      despues: JSON.stringify({ referencia_embarque: nuevo.referencia_embarque, estado: 'Programado' }),
      motivo: data.observaciones || 'Programación de embarque',
    });

    return {
      ...nuevo,
      ...(data.folio_pedido ? { folio_pedido: data.folio_pedido } : {}),
      cajas: [],
      total_cajas: 0,
      total_piezas: 0,
    };
  }

  // INC-C / F-11: Consultar si existen unidades no liberadas (o pendientes de Calidad) en el embarque
  async getUnidadesNoLiberadas(idEmbarque: number) {
    const query = `
      SELECT u.numero_serie, c.codigo_caja, COALESCE(ec_cal.nombre_estado, 'Pendiente de Calidad') as estado_calidad
      FROM embarque_caja ec
      JOIN detalle_caja dc ON ec.id_caja = dc.id_caja AND dc.activo = TRUE
      JOIN cajas c ON ec.id_caja = c.id
      JOIN unidades u ON dc.id_unidad = u.id
      LEFT JOIN catalogo_estados_calidad ec_cal ON u.id_estado_calidad = ec_cal.id
      WHERE ec.id_embarque = $1
        AND ec.fecha_retiro IS NULL
        AND (u.id_estado_calidad IS NULL OR COALESCE(ec_cal.permite_empaque, FALSE) = FALSE);
    `;
    const res = await pool.query(query, [idEmbarque]);
    return res.rows;
  }

  // F-10: Consultar si hay cajas abiertas en el embarque
  async getCajasAbiertas(idEmbarque: number) {
    const query = `
      SELECT c.id, c.codigo_caja, c.estado
      FROM embarque_caja ec
      JOIN cajas c ON ec.id_caja = c.id
      WHERE ec.id_embarque = $1
        AND ec.fecha_retiro IS NULL
        AND c.estado <> 'Cerrada';
    `;
    const res = await pool.query(query, [idEmbarque]);
    return res.rows;
  }

  async despachar(id: number, idUsuarioConfirmo: number) {
    const prev = await this.getById(id);
    const query = `
      UPDATE embarque
      SET estado = 'Despachado', 
          fecha_salida = CURRENT_TIMESTAMP, 
          id_usuario_confirmo = $1
      WHERE id = $2
      RETURNING *;
    `;
    const res = await pool.query(query, [idUsuarioConfirmo, id]);
    const despachado = res.rows[0];

    // RNF-03: Registrar en embarque_historial
    await pool.query(
      `INSERT INTO embarque_historial (id_embarque, operacion, estado_anterior, estado_nuevo, id_usuario, detalle)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        id,
        'Confirmación de despacho',
        prev?.estado || 'En Carga',
        'Despachado',
        idUsuarioConfirmo,
        'Salida de embarque confirmada tras revalidación de Calidad (F-11 / INC-C)',
      ]
    );

    // RN-12 / BD-15: Registrar en bitácora unificada
    await registrarAuditoria(pool, {
      id_usuario: idUsuarioConfirmo,
      modulo: 'Embarques',
      accion: `Despacho confirmado de embarque ${despachado?.referencia_embarque || id}`,
      entidad: 'embarque',
      id_registro: id,
      antes: prev?.estado || 'En Carga',
      despues: 'Despachado',
      motivo: 'Salida autorizada de planta',
    });

    return despachado;
  }

  async asignarCaja(idEmbarque: number, idCaja: number, idUsuario: number) {
    const prev = await this.getById(idEmbarque);
    const query = `
      INSERT INTO embarque_caja (id_embarque, id_caja, id_usuario_asigna)
      VALUES ($1, $2, $3)
      RETURNING *;
    `;
    const res = await pool.query(query, [idEmbarque, idCaja, idUsuario]);
    const asignada = res.rows[0];

    if (prev && prev.estado === 'Programado') {
      await pool.query(`UPDATE embarque SET estado = 'En Carga' WHERE id = $1`, [idEmbarque]);
    }

    // RNF-03: Registrar en embarque_historial
    await pool.query(
      `INSERT INTO embarque_historial (id_embarque, operacion, estado_anterior, estado_nuevo, id_caja, id_usuario, detalle)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        idEmbarque,
        'Carga de caja al embarque',
        prev?.estado || 'Programado',
        prev?.estado === 'Programado' ? 'En Carga' : prev?.estado || 'En Carga',
        idCaja,
        idUsuario,
        `Caja ID ${idCaja} asignada al embarque`,
      ]
    );

    // RN-12 / BD-15: Registrar en bitácora unificada
    await registrarAuditoria(pool, {
      id_usuario: idUsuario,
      modulo: 'Embarques',
      accion: `Asignación de caja ID ${idCaja} a embarque ID ${idEmbarque}`,
      entidad: 'embarque_caja',
      id_registro: asignada.id,
      despues: JSON.stringify({ id_embarque: idEmbarque, id_caja: idCaja }),
      motivo: 'Carga en andén',
    });

    return asignada;
  }

  async retirarCaja(idEmbarque: number, idCaja: number, idUsuario: number, motivo: string) {
    const prev = await this.getById(idEmbarque);
    const query = `
      UPDATE embarque_caja
      SET fecha_retiro = CURRENT_TIMESTAMP, 
          id_usuario_retira = $1,
          motivo_retiro = $2
      WHERE id_embarque = $3 AND id_caja = $4 AND fecha_retiro IS NULL
      RETURNING *;
    `;
    const res = await pool.query(query, [idUsuario, motivo, idEmbarque, idCaja]);
    const retirada = res.rows[0];

    // RNF-03 / RF-22: Registrar retiro en embarque_historial con motivo y usuario
    await pool.query(
      `INSERT INTO embarque_historial (id_embarque, operacion, estado_anterior, estado_nuevo, id_caja, id_usuario, detalle)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        idEmbarque,
        'Retiro de caja del embarque',
        prev?.estado || 'En Carga',
        prev?.estado || 'En Carga',
        idCaja,
        idUsuario,
        `Caja ID ${idCaja} retirada. Motivo: ${motivo}`,
      ]
    );

    // RN-12 / BD-15: Registrar en bitácora unificada
    await registrarAuditoria(pool, {
      id_usuario: idUsuario,
      modulo: 'Embarques',
      accion: `Retiro de caja ID ${idCaja} del embarque ID ${idEmbarque}`,
      entidad: 'embarque_caja',
      id_registro: retirada?.id || idEmbarque,
      antes: `id_caja=${idCaja} (Activa)`,
      despues: `id_caja=${idCaja} (Retirada)`,
      motivo: motivo,
    });

    return retirada;
  }

  async cancelar(id: number, idUsuario: number, motivo: string) {
    const prev = await this.getById(id);
    const liberadas = await pool.query(
      `UPDATE embarque_caja
       SET fecha_retiro = CURRENT_TIMESTAMP, id_usuario_retira = $1, motivo_retiro = $2
       WHERE id_embarque = $3 AND fecha_retiro IS NULL
       RETURNING id_caja;`,
      [idUsuario, `Cancelación del embarque: ${motivo}`, id]
    );
    const res = await pool.query(`UPDATE embarque SET estado = 'Cancelado' WHERE id = $1 RETURNING *;`, [id]);
    const cancelado = res.rows[0];

    // RNF-03: historial del embarque
    await pool.query(
      `INSERT INTO embarque_historial (id_embarque, operacion, estado_anterior, estado_nuevo, id_usuario, detalle)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [id, 'Cancelación de embarque', prev?.estado, 'Cancelado', idUsuario, `Motivo: ${motivo}. Cajas liberadas: ${liberadas.rows.length}`]
    );

    // RN-12: bitácora con antes y después
    await registrarAuditoria(pool, {
      id_usuario: idUsuario,
      modulo: 'Embarques',
      accion: `Cancelación de embarque ${cancelado.referencia_embarque}`,
      entidad: 'embarque',
      id_registro: id,
      antes: { estado: prev?.estado, cajas: liberadas.rows.map((r: any) => r.id_caja) },
      despues: { estado: 'Cancelado', cajas: [] },
      motivo,
    });

    return { ...cancelado, cajas_liberadas: liberadas.rows.length };
  }

  async getHistorial(idEmbarque: number) {
    const query = `
      SELECT eh.*, u.nombre_completo as usuario_nombre, c.codigo_caja
      FROM embarque_historial eh
      JOIN usuarios u ON eh.id_usuario = u.id
      LEFT JOIN cajas c ON eh.id_caja = c.id
      WHERE eh.id_embarque = $1
      ORDER BY eh.id DESC;
    `;
    const res = await pool.query(query, [idEmbarque]);
    return res.rows;
  }
}
