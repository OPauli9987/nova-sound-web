import { pool } from '../config/db.js';
import { registrarAuditoria } from '../utils/auditoria.js';

export class ParametrosRepository {
  async getAll() {
    const res = await pool.query('SELECT * FROM parametros_sistema ORDER BY id ASC;');
    return res.rows;
  }

  async update(id: number, valor: string | number) {
    const res = await pool.query(
      'UPDATE parametros_sistema SET valor = $1 WHERE id = $2 RETURNING *;',
      [String(valor), id]
    );
    return res.rows[0];
  }
}

export class BitacoraRepository {
  // RF-30: consulta con filtros y paginación (la escritura va solo por registrarAuditoria)
  async buscar(filtros: {
    fecha_desde?: string;
    fecha_hasta?: string;
    id_usuario?: number;
    modulo?: string;
    entidad?: string;
    texto?: string;
    pagina: number;
    por_pagina: number;
  }) {
    const condiciones: string[] = [];
    const params: unknown[] = [];
    const agregar = (condicion: string, valor: unknown) => {
      params.push(valor);
      condiciones.push(condicion.replace('?', `$${params.length}`));
    };
    if (filtros.fecha_desde) agregar('DATE(b.fecha_hora) >= ?::date', filtros.fecha_desde);
    if (filtros.fecha_hasta) agregar('DATE(b.fecha_hora) <= ?::date', filtros.fecha_hasta);
    if (filtros.id_usuario) agregar('b.id_usuario = ?', filtros.id_usuario);
    if (filtros.modulo) agregar('b.modulo = ?', filtros.modulo);
    if (filtros.entidad) agregar('b.entidad = ?', filtros.entidad);
    if (filtros.texto) agregar("(b.accion ILIKE '%' || ? || '%' OR COALESCE(b.motivo, '') ILIKE '%' || $" + (params.length + 1) + " || '%')", filtros.texto);
    if (filtros.texto) params.push(filtros.texto);
    const where = condiciones.length ? `WHERE ${condiciones.join(' AND ')}` : '';

    const total = await pool.query(`SELECT COUNT(*)::int AS n FROM bitacora b ${where}`, params);
    const filas = await pool.query(
      `SELECT b.*, u.nombre_completo, u.nomina
       FROM bitacora b
       LEFT JOIN usuarios u ON b.id_usuario = u.id
       ${where}
       ORDER BY b.id DESC
       LIMIT $${params.length + 1} OFFSET $${params.length + 2};`,
      [...params, filtros.por_pagina, (filtros.pagina - 1) * filtros.por_pagina]
    );
    const modulos = await pool.query('SELECT DISTINCT modulo FROM bitacora ORDER BY modulo');
    return {
      total: total.rows[0].n,
      pagina: filtros.pagina,
      por_pagina: filtros.por_pagina,
      modulos: modulos.rows.map((r: any) => r.modulo),
      filas: filas.rows,
    };
  }
}

export class RespaldosRepository {
  async getAll() {
    const query = `
      SELECT r.*, u.nombre_completo, u.usuario_login
      FROM respaldos_log r
      LEFT JOIN usuarios u ON r.id_usuario = u.id
      ORDER BY r.id DESC;
    `;
    const res = await pool.query(query);
    return res.rows;
  }

  async insert(idUsuario: number, exitoso: boolean, archivo?: string) {
    const query = `
      INSERT INTO respaldos_log (id_usuario, exitoso, archivo_respaldo)
      VALUES ($1, $2, $3)
      RETURNING *;
    `;
    const res = await pool.query(query, [idUsuario, exitoso, archivo ?? null]);
    return res.rows[0];
  }

  // DOC-07 / D6: tablas de trazabilidad incluidas en el respaldo
  async exportarTablas() {
    const tablas = [
      'pedido', 'pedido_detalle', 'ordenes', 'historial_ordenes', 'objetivos',
      'ensamble', 'defectos_ensamble', 'prueba_funcional', 'prueba_defectos',
      'unidades', 'inspecciones_calidad', 'detalle_defectos_unidad', 'historial_unidades',
      'cajas', 'detalle_caja', 'bitacora_permisos', 'embarque', 'embarque_caja', 'embarque_historial',
      'cierres_turno', 'solicitudes_autorizacion', 'bitacora',
    ];
    const datos: Record<string, unknown[]> = {};
    for (const tabla of tablas) {
      const res = await pool.query(`SELECT * FROM ${tabla} ORDER BY id ASC`);
      datos[tabla] = res.rows;
    }
    return datos;
  }
}
