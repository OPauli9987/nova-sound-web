import { pool } from '../config/db.js';
import { errorConEstado, esFechaValida, hoyLocal } from '../utils/errores.js';
import type { Orden } from '../types/index.js';
import { registrarAuditoria } from '../utils/auditoria.js';

export class OrdenesRepository {
  // RF-03: avance de cada orden por etapa, faltante de la orden y faltante del pedido.
  // El faltante del pedido se calcula una vez para todo el pedido (mismo modelo y color) y se indica
  // cuántas órdenes lo comparten, para no sumarlo dos veces.
  async getAll(idLinea?: number): Promise<Orden[]> {
    const params: any[] = [];
    let filtro = '';
    if (idLinea) {
      params.push(idLinea);
      filtro = 'WHERE o.id_linea_asignada = $1';
    }
    const res = await pool.query(
      `SELECT o.*,
              c.nombre_cliente,
              m.nombre_modelo,
              col.nombre_color,
              l.nombre_linea,
              p.folio AS folio_pedido,
              pd.cantidad_solicitada AS cantidad_solicitada_pedido,
              COALESCE(ens.total, 0)::int AS cantidad_ensamblada,
              COALESCE(prb.probadas, 0)::int AS cantidad_probada,
              COALESCE(un.aprobadas, 0)::int AS cantidad_aprobada,
              COALESCE(un.empacadas, 0)::int AS cantidad_empacada,
              COALESCE(un.embarcadas, 0)::int AS cantidad_embarcada,
              COALESCE(un.scrap, 0)::int AS cantidad_scrap,
              GREATEST(o.cantidad - COALESCE(un.aprobadas, 0), 0)::int AS faltante_orden,
              CASE WHEN pd.id IS NULL THEN NULL
                   ELSE GREATEST(pd.cantidad_solicitada - COALESCE(ped.liberadas, 0), 0)::int END AS faltante_pedido,
              CASE WHEN o.id_pedido IS NULL THEN 1 ELSE ped.ordenes::int END AS ordenes_en_pedido
       FROM ordenes o
       LEFT JOIN clientes c ON o.id_cliente = c.id
       LEFT JOIN modelos m ON o.id_modelo = m.id
       LEFT JOIN colores col ON o.id_color = col.id
       LEFT JOIN lineas l ON o.id_linea_asignada = l.id
       LEFT JOIN pedido p ON o.id_pedido = p.id
       LEFT JOIN pedido_detalle pd ON o.id_pedido = pd.id_pedido AND o.id_modelo = pd.id_modelo AND o.id_color = pd.id_color
       LEFT JOIN (SELECT id_orden, SUM(cantidad) AS total FROM ensamble GROUP BY id_orden) ens ON ens.id_orden = o.id
       LEFT JOIN (
         SELECT id_orden, COUNT(*) FILTER (WHERE id_prueba_origen IS NULL) AS probadas
         FROM prueba_funcional GROUP BY id_orden
       ) prb ON prb.id_orden = o.id
       LEFT JOIN (
         SELECT u.id_orden,
                COUNT(*) FILTER (WHERE u.id_estado_calidad = 1) AS aprobadas,
                COUNT(*) FILTER (WHERE u.id_caja IS NOT NULL) AS empacadas,
                COUNT(*) FILTER (WHERE EXISTS (
                  SELECT 1 FROM detalle_caja dc
                  JOIN embarque_caja ec ON ec.id_caja = dc.id_caja AND ec.fecha_retiro IS NULL
                  JOIN embarque e ON e.id = ec.id_embarque AND e.estado = 'Despachado'
                  WHERE dc.id_unidad = u.id AND dc.activo = TRUE)) AS embarcadas,
                COUNT(*) FILTER (WHERE u.id_estado_calidad = 4) AS scrap
         FROM unidades u GROUP BY u.id_orden
       ) un ON un.id_orden = o.id
       LEFT JOIN LATERAL (
         SELECT COUNT(DISTINCT o2.id) AS ordenes,
                COUNT(u2.id) FILTER (WHERE u2.id_estado_calidad = 1) AS liberadas
         FROM ordenes o2
         LEFT JOIN unidades u2 ON u2.id_orden = o2.id
         WHERE o.id_pedido IS NOT NULL AND o2.id_pedido = o.id_pedido AND o2.id_modelo = o.id_modelo AND o2.id_color = o.id_color
       ) ped ON TRUE
       ${filtro}
       ORDER BY o.id ASC;`,
      params
    );
    return res.rows;
  }

  // DOC-02: línea de tiempo de la orden (más antiguo primero)
  async getHistorial(idOrden: number) {
    const res = await pool.query(
      `SELECT h.id, h.fecha_hora, h.accion, h.estado_anterior, h.estado_nuevo, h.comentario,
              u.nombre_completo AS usuario_nombre
       FROM historial_ordenes h
       LEFT JOIN usuarios u ON u.id = h.id_usuario
       WHERE h.id_orden = $1
       ORDER BY h.id ASC`,
      [idOrden]
    );
    return res.rows;
  }

  async getById(id: number): Promise<Orden | null> {
    const query = `
      SELECT o.*, 
             c.nombre_cliente, 
             m.nombre_modelo, 
             col.nombre_color, 
             l.nombre_linea
      FROM ordenes o
      LEFT JOIN clientes c ON o.id_cliente = c.id
      LEFT JOIN modelos m ON o.id_modelo = m.id
      LEFT JOIN colores col ON o.id_color = col.id
      LEFT JOIN lineas l ON o.id_linea_asignada = l.id
      WHERE o.id = $1;
    `;
    const res = await pool.query(query, [id]);
    return res.rows[0] || null;
  }

  async create(data: {
    folio: string;
    id_pedido?: number;
    id_cliente: number;
    id_modelo: number;
    id_color: number;
    cantidad: number;
    fecha_compromiso: string;
    id_usuario_registro: number;
    id_linea_asignada?: number;
  }): Promise<Orden> {
    // DOC-01: folio único con mensaje claro
    const existe = await pool.query('SELECT 1 FROM ordenes WHERE folio = $1', [data.folio]);
    if (existe.rows.length > 0) throw errorConEstado('El folio ya existe', 409);

    // RF-02: con línea desde la captura queda "Asignada"; pasa a "En Proceso" con el primer ensamble
    const estadoInicial = data.id_linea_asignada ? 'Asignada' : 'Programada';
    const query = `
      INSERT INTO ordenes (
        folio, id_pedido, id_cliente, id_modelo, id_color,
        cantidad, fecha_compromiso, id_usuario_registro,
        estado, id_linea_asignada, id_usuario_asigno, fecha_asignacion
      )
      VALUES (
        $1, $2, $3, $4, $5,
        $6, $7, $8,
        $9, $10::int, 
        CASE WHEN $10::int IS NOT NULL THEN $8::int ELSE NULL END,
        CASE WHEN $10::int IS NOT NULL THEN CURRENT_TIMESTAMP ELSE NULL END
      )
      RETURNING *;
    `;
    const values = [
      data.folio,
      data.id_pedido || null,
      data.id_cliente,
      data.id_modelo,
      data.id_color,
      data.cantidad,
      data.fecha_compromiso,
      data.id_usuario_registro,
      estadoInicial,
      data.id_linea_asignada || null,
    ];
    const res = await pool.query(query, values);
    const nueva = res.rows[0];

    await pool.query(
      `INSERT INTO historial_ordenes (id_orden, id_usuario, accion, estado_anterior, estado_nuevo, comentario)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [nueva.id, data.id_usuario_registro, 'Registro de Orden', null, estadoInicial, `Orden ${nueva.folio} registrada`]
    );

    await registrarAuditoria(pool, {
      id_usuario: data.id_usuario_registro,
      modulo: 'Órdenes',
      accion: `Creación de orden ${nueva.folio}`,
      entidad: 'ordenes',
      id_registro: nueva.id,
      despues: JSON.stringify({ folio: nueva.folio, cantidad: nueva.cantidad, estado: estadoInicial }),
      motivo: 'Captura de orden de producción',
    });

    return nueva;
  }

  // RF-02 / DOC-09: asignación con la fila de la orden bloqueada; reasignar a otra línea exige motivo
  async asignarLinea(idOrden: number, idLinea: number, idUsuario: number, motivo?: string): Promise<Orden | null> {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const prevRes = await client.query('SELECT * FROM ordenes WHERE id = $1 FOR UPDATE', [idOrden]);
      const prev = prevRes.rows[0];
      if (!prev) {
        await client.query('ROLLBACK');
        return null;
      }

      const reasigna = prev.id_linea_asignada !== null && Number(prev.id_linea_asignada) !== Number(idLinea);
      const motivoLimpio = motivo?.trim() ?? '';
      if (reasigna && motivoLimpio.length < 5) {
        throw errorConEstado(
          `La orden ${prev.folio} ya está asignada a la línea ${prev.id_linea_asignada}. Para reasignarla indique el motivo (mínimo 5 caracteres).`,
          400
        );
      }
      const estadoNuevo = prev.estado === 'Programada' || prev.estado === 'Asignada' ? 'Asignada' : prev.estado;

      const res = await client.query(
        `UPDATE ordenes
         SET id_linea_asignada = $1,
             id_usuario_asigno = $2,
             fecha_asignacion = CURRENT_TIMESTAMP,
             estado = $3
         WHERE id = $4
         RETURNING *;`,
        [idLinea, idUsuario, estadoNuevo, idOrden]
      );
      const actualizada = res.rows[0];

      await client.query(
        `INSERT INTO historial_ordenes (id_orden, id_usuario, accion, estado_anterior, estado_nuevo, comentario)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          idOrden,
          idUsuario,
          reasigna ? 'Reasignación de Línea' : 'Asignación de Línea',
          prev.estado,
          estadoNuevo,
          reasigna
            ? `Reasignada de línea ID ${prev.id_linea_asignada} a línea ID ${idLinea}. Motivo: ${motivoLimpio}`
            : `Asignada a línea ID ${idLinea}`,
        ]
      );

      await registrarAuditoria(client, {
        id_usuario: idUsuario,
        modulo: 'Órdenes',
        accion: `${reasigna ? 'Reasignación' : 'Asignación'} de orden ${actualizada.folio} a línea ID ${idLinea}`,
        entidad: 'ordenes',
        id_registro: idOrden,
        antes: JSON.stringify({ id_linea_asignada: prev.id_linea_asignada, estado: prev.estado }),
        despues: JSON.stringify({ id_linea_asignada: idLinea, estado: estadoNuevo }),
        motivo: motivoLimpio || 'Asignación formal de línea de producción (F-02)',
      });

      await client.query('COMMIT');
      return actualizada;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async update(
    idOrden: number,
    data: {
      folio?: string;
      id_cliente?: number;
      id_modelo?: number;
      id_color?: number;
      cantidad?: number;
      fecha_compromiso?: string;
      id_linea_asignada?: number | null;
      estado?: string;
      id_usuario: number;
      motivo?: string;
    }
  ): Promise<Orden | null> {
    const prev = await this.getById(idOrden);
    if (!prev) return null;

    // RN-03: con unidades ya emitidas, el modelo y el color de la orden no cambian
    const cambiaModelo = data.id_modelo !== undefined && Number(data.id_modelo) !== Number(prev.id_modelo);
    const cambiaColor = data.id_color !== undefined && Number(data.id_color) !== Number(prev.id_color);
    if (cambiaModelo || cambiaColor) {
      const conUnidades = await pool.query('SELECT 1 FROM unidades WHERE id_orden = $1 LIMIT 1', [idOrden]);
      if (conUnidades.rows.length > 0) {
        const err = new Error(
          `La orden ${prev.folio} ya tiene unidades con número de serie; no se puede cambiar su modelo ni su color.`
        );
        (err as any).statusCode = 409;
        throw err;
      }
    }

    const idLinea = data.id_linea_asignada !== undefined ? data.id_linea_asignada : prev.id_linea_asignada;
    // RF-02: reasignar a otra línea exige motivo
    const reasigna =
      data.id_linea_asignada !== undefined &&
      data.id_linea_asignada !== null &&
      prev.id_linea_asignada !== null &&
      Number(data.id_linea_asignada) !== Number(prev.id_linea_asignada);
    if (reasigna && (data.motivo?.trim().length ?? 0) < 5) {
      throw errorConEstado('Para reasignar la orden a otra línea indique el motivo (mínimo 5 caracteres).', 400);
    }
    const estado = data.estado || (idLinea && prev.estado === 'Programada' ? 'Asignada' : prev.estado);
    const fechaPrev =
      (prev.fecha_compromiso as unknown) instanceof Date
        ? (prev.fecha_compromiso as unknown as Date).toISOString().slice(0, 10)
        : String(prev.fecha_compromiso).slice(0, 10);
    const fechaCompromiso = data.fecha_compromiso ? String(data.fecha_compromiso).slice(0, 10) : fechaPrev;
    // DOC-01: si la fecha compromiso cambia, debe ser válida y no anterior a hoy
    if (fechaCompromiso !== fechaPrev) {
      if (!esFechaValida(fechaCompromiso)) throw errorConEstado('La fecha compromiso debe ser una fecha válida con formato AAAA-MM-DD.', 400);
      if (fechaCompromiso < hoyLocal()) throw errorConEstado('La fecha compromiso no puede ser anterior a hoy.', 400);
    }
    // DOC-01: folio único con mensaje claro
    if (data.folio && data.folio !== prev.folio) {
      const existe = await pool.query('SELECT 1 FROM ordenes WHERE folio = $1 AND id <> $2', [data.folio, idOrden]);
      if (existe.rows.length > 0) throw errorConEstado('El folio ya existe', 409);
    }

    const query = `
      UPDATE ordenes
      SET folio = $1,
          id_cliente = $2,
          id_modelo = $3,
          id_color = $4,
          cantidad = $5,
          fecha_compromiso = $6,
          id_linea_asignada = $7::int,
          estado = $8,
          id_usuario_asigno = CASE WHEN $7::int IS NOT NULL THEN $9::int ELSE id_usuario_asigno END,
          fecha_asignacion = CASE WHEN $7::int IS NOT NULL AND fecha_asignacion IS NULL THEN CURRENT_TIMESTAMP ELSE fecha_asignacion END
      WHERE id = $10
      RETURNING *;
    `;
    const res = await pool.query(query, [
      data.folio ?? prev.folio,
      data.id_cliente ?? prev.id_cliente,
      data.id_modelo ?? prev.id_modelo,
      data.id_color ?? prev.id_color,
      data.cantidad ?? prev.cantidad,
      fechaCompromiso,
      idLinea ?? null,
      estado,
      data.id_usuario,
      idOrden,
    ]);
    const actualizada = res.rows[0] || null;

    if (actualizada) {
      await pool.query(
        `INSERT INTO historial_ordenes (id_orden, id_usuario, accion, estado_anterior, estado_nuevo, comentario)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          idOrden,
          data.id_usuario,
          estado === 'Cancelada' && prev.estado !== 'Cancelada' ? 'Cancelación de Orden' : 'Edición de Orden',
          prev.estado,
          estado,
          `Orden ${actualizada.folio} actualizada. Motivo: ${data.motivo?.trim() || 'sin motivo'}`,
        ]
      );

      await registrarAuditoria(pool, {
        id_usuario: data.id_usuario,
        modulo: 'Órdenes',
        accion: `Edición de orden ${actualizada.folio}`,
        entidad: 'ordenes',
        id_registro: idOrden,
        // RN-12: todos los datos editables de la orden, antes y después
        antes: {
          folio: prev.folio,
          id_cliente: prev.id_cliente,
          id_modelo: prev.id_modelo,
          id_color: prev.id_color,
          cantidad: prev.cantidad,
          fecha_compromiso: fechaPrev,
          id_linea_asignada: prev.id_linea_asignada,
          estado: prev.estado,
        },
        despues: {
          folio: actualizada.folio,
          id_cliente: actualizada.id_cliente,
          id_modelo: actualizada.id_modelo,
          id_color: actualizada.id_color,
          cantidad: actualizada.cantidad,
          fecha_compromiso: fechaCompromiso,
          id_linea_asignada: actualizada.id_linea_asignada,
          estado: actualizada.estado,
        },
        motivo: data.motivo?.trim() || 'Actualización de orden de producción',
      });
    }

    return actualizada;
  }
}
