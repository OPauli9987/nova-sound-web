import { pool } from '../config/db.js';
import type { EnsambleLote } from '../types/index.js';

export class EnsambleRepository {
  // BD-10: Conteo de ensamble con id_linea y fecha_produccion; sin id_modelo
  async registrarConteo(data: {
    id_orden: number;
    id_linea: number;
    id_turno: number;
    id_operador: number;
    cantidad: number;
    id_usuario_registro: number;
  }, client: any = pool): Promise<EnsambleLote> {
    const query = `
      INSERT INTO ensamble (
        id_orden, id_linea, id_turno, id_operador, cantidad, fecha_produccion, id_usuario_registro
      )
      VALUES ($1, $2, $3, $4, $5, CURRENT_DATE, $6)
      RETURNING *;
    `;
    const values = [
      data.id_orden,
      data.id_linea,
      data.id_turno,
      data.id_operador,
      data.cantidad,
      data.id_usuario_registro,
    ];
    const res = await client.query(query, values);
    return res.rows[0];
  }

  // DOC-10: conteo al que se liga un defecto
  async getEnsambleById(id: number) {
    const res = await pool.query('SELECT id, id_orden, cantidad FROM ensamble WHERE id = $1', [id]);
    return res.rows[0] || null;
  }

  async ultimoEnsambleDeOrden(idOrden: number) {
    const res = await pool.query('SELECT id, id_orden, cantidad FROM ensamble WHERE id_orden = $1 ORDER BY id DESC LIMIT 1', [idOrden]);
    return res.rows[0] || null;
  }

  // DOC-10: piezas ensambladas de la orden y piezas con defecto de ensamble ya registradas
  async totalesOrden(idOrden: number): Promise<{ ensambladas: number; con_defecto: number }> {
    const res = await pool.query(
      `SELECT
         (SELECT COALESCE(SUM(cantidad), 0) FROM ensamble WHERE id_orden = $1)::int AS ensambladas,
         (SELECT COALESCE(SUM(d.cantidad), 0) FROM defectos_ensamble d JOIN ensamble e ON e.id = d.id_ensamble WHERE e.id_orden = $1)::int AS con_defecto`,
      [idOrden]
    );
    return res.rows[0];
  }

  async defectoExiste(idDefecto: number) {
    const res = await pool.query('SELECT 1 FROM catalogo_defectos WHERE id = $1 AND activo = TRUE', [idDefecto]);
    return res.rows.length > 0;
  }

  // DOC-03: registros de ensamble con orden, modelo, color, operador y piezas con defecto
  async exportar(filtros: { fecha_desde?: string; fecha_hasta?: string; id_linea?: number; id_turno?: number; id_orden?: number }) {
    const condiciones: string[] = [];
    const params: unknown[] = [];
    const agregar = (condicion: string, valor: unknown) => {
      params.push(valor);
      condiciones.push(condicion.replace('?', `$${params.length}`));
    };
    if (filtros.fecha_desde) agregar('e.fecha_produccion >= ?::date', filtros.fecha_desde);
    if (filtros.fecha_hasta) agregar('e.fecha_produccion <= ?::date', filtros.fecha_hasta);
    if (filtros.id_linea) agregar('e.id_linea = ?', filtros.id_linea);
    if (filtros.id_turno) agregar('e.id_turno = ?', filtros.id_turno);
    if (filtros.id_orden) agregar('e.id_orden = ?', filtros.id_orden);
    const res = await pool.query(
      `SELECT TO_CHAR(e.fecha_produccion, 'YYYY-MM-DD') AS fecha, t.nombre_turno, l.nombre_linea, o.folio,
              m.nombre_modelo, col.nombre_color, u.nombre_completo AS operador, e.cantidad,
              COALESCE((SELECT SUM(d.cantidad) FROM defectos_ensamble d WHERE d.id_ensamble = e.id), 0)::int AS piezas_con_defecto,
              e.fecha_hora AS fecha_registro
       FROM ensamble e
       JOIN ordenes o ON o.id = e.id_orden
       JOIN modelos m ON m.id = o.id_modelo
       JOIN colores col ON col.id = o.id_color
       JOIN turnos t ON t.id = e.id_turno
       JOIN lineas l ON l.id = e.id_linea
       LEFT JOIN usuarios u ON u.id = e.id_operador
       ${condiciones.length ? `WHERE ${condiciones.join(' AND ')}` : ''}
       ORDER BY e.id ASC`,
      params
    );
    return res.rows;
  }

  async getConteoPorTurno(fecha: string, idTurno: number, idLinea: number): Promise<number> {
    const query = `
      SELECT COALESCE(SUM(cantidad), 0) as total
      FROM ensamble
      WHERE fecha_produccion = $1 AND id_turno = $2 AND id_linea = $3;
    `;
    const res = await pool.query(query, [fecha, idTurno, idLinea]);
    return Number(res.rows[0]?.total || 0);
  }

  async getHistorialReciente(idLinea?: number, limit = 20) {
    let query = `
      SELECT e.*, 
             o.folio as folio_orden,
             m.nombre_modelo,
             col.nombre_color,
             u.nombre_completo as nombre_operador,
             l.nombre_linea,
             t.nombre_turno,
             COALESCE(d.piezas_defecto, 0) AS piezas_defecto
      FROM ensamble e
      JOIN ordenes o ON e.id_orden = o.id
      JOIN modelos m ON o.id_modelo = m.id
      JOIN colores col ON o.id_color = col.id
      JOIN usuarios u ON e.id_operador = u.id
      JOIN lineas l ON e.id_linea = l.id
      JOIN turnos t ON e.id_turno = t.id
      LEFT JOIN (
        SELECT id_ensamble, SUM(cantidad)::int AS piezas_defecto
        FROM defectos_ensamble
        GROUP BY id_ensamble
      ) d ON d.id_ensamble = e.id
    `;

    const params: any[] = [];
    if (idLinea) {
      query += ` WHERE e.id_linea = $1 `;
      params.push(idLinea);
    }

    query += ` ORDER BY e.id DESC LIMIT $${params.length + 1};`;
    params.push(limit);

    const res = await pool.query(query, params);
    return res.rows;
  }

  // BD-06: defectos_ensamble con FK a ensamble y al catálogo de defectos
  async registrarDefecto(data: {
    id_ensamble: number;
    id_defecto: number;
    etapa?: string;
    cantidad: number;
    motivo: string;
    id_usuario_registro: number;
  }) {
    const query = `
      INSERT INTO defectos_ensamble (id_ensamble, id_defecto, etapa, cantidad, motivo, id_usuario_registro)
      VALUES ($1, $2, $3, $4, $5, $6)
      RETURNING *;
    `;
    const res = await pool.query(query, [
      data.id_ensamble,
      data.id_defecto,
      data.etapa || 'Ensamble Mecánico',
      data.cantidad || 1,
      data.motivo,
      data.id_usuario_registro,
    ]);
    return res.rows[0];
  }

  async getDefectosRecientes(idLinea?: number, limit = 50) {
    let query = `
      SELECT de.id, de.id_ensamble, e.id_orden, e.id_linea, e.id_turno, e.id_operador,
             de.id_defecto, cd.descripcion as defecto_descripcion,
             de.cantidad, de.motivo as observaciones, de.fecha_hora as fecha_hora
      FROM defectos_ensamble de
      JOIN ensamble e ON de.id_ensamble = e.id
      JOIN catalogo_defectos cd ON de.id_defecto = cd.id
    `;
    const params: any[] = [];
    if (idLinea) {
      query += ` WHERE e.id_linea = $1 `;
      params.push(idLinea);
    }
    query += ` ORDER BY de.id DESC LIMIT $${params.length + 1};`;
    params.push(limit);

    const res = await pool.query(query, params);
    return res.rows;
  }
}