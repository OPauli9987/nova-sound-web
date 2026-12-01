import { pool } from '../config/db.js';
import type { Objetivo } from '../types/index.js';

export class ReportesRepository {
  // BD-11 / RF-05: Consultar objetivos por fecha, turno, línea y modelo
  async getObjetivos(filtros: {
    fecha?: string;
    id_turno?: number;
    id_linea?: number;
    id_modelo?: number;
  }): Promise<Objetivo[]> {
    const conditions: string[] = [];
    const params: any[] = [];

    if (filtros.fecha) {
      params.push(filtros.fecha);
      conditions.push(`obj.fecha = $${params.length}`);
    }
    if (filtros.id_turno) {
      params.push(filtros.id_turno);
      conditions.push(`obj.id_turno = $${params.length}`);
    }
    if (filtros.id_linea) {
      params.push(filtros.id_linea);
      conditions.push(`obj.id_linea = $${params.length}`);
    }
    if (filtros.id_modelo) {
      params.push(filtros.id_modelo);
      conditions.push(`obj.id_modelo = $${params.length}`);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const query = `
      SELECT obj.*,
             t.nombre_turno,
             l.nombre_linea,
             m.nombre_modelo
      FROM objetivos obj
      JOIN turnos t ON obj.id_turno = t.id
      JOIN lineas l ON obj.id_linea = l.id
      JOIN modelos m ON obj.id_modelo = m.id
      ${whereClause}
      ORDER BY obj.fecha DESC, obj.id_linea ASC, obj.id_turno ASC;
    `;
    const res = await pool.query(query, params);
    return res.rows;
  }

  // BD-11 / RF-05: Crear o actualizar objetivo por clave única (fecha + turno + línea + modelo)
  async upsertObjetivo(data: {
    fecha: string;
    id_turno: number;
    id_linea: number;
    id_modelo: number;
    cantidad_objetivo: number;
  }): Promise<Objetivo> {
    const query = `
      INSERT INTO objetivos (fecha, id_turno, id_linea, id_modelo, cantidad_objetivo)
      VALUES ($1, $2, $3, $4, $5)
      ON CONFLICT (fecha, id_turno, id_linea, id_modelo)
      DO UPDATE SET cantidad_objetivo = EXCLUDED.cantidad_objetivo
      RETURNING *;
    `;
    const res = await pool.query(query, [
      data.fecha,
      data.id_turno,
      data.id_linea,
      data.id_modelo,
      data.cantidad_objetivo,
    ]);
    return res.rows[0];
  }

  async getObjetivoById(id: number): Promise<Objetivo | null> {
    const res = await pool.query('SELECT * FROM objetivos WHERE id = $1', [id]);
    return res.rows[0] || null;
  }

  // RF-05: corregir la cantidad de un objetivo ya definido (fecha, turno, línea y modelo no cambian)
  async actualizarCantidadObjetivo(id: number, cantidad: number): Promise<Objetivo | null> {
    const res = await pool.query('UPDATE objetivos SET cantidad_objetivo = $2 WHERE id = $1 RETURNING *', [id, cantidad]);
    return res.rows[0] || null;
  }

  async eliminarObjetivo(id: number): Promise<boolean> {
    const res = await pool.query('DELETE FROM objetivos WHERE id = $1', [id]);
    return (res.rowCount ?? 0) > 0;
  }

  // RF-27 / P-31: Distribución de calidad con Retrabajo y Retención SEPARADOS
  // RF-27: filtro por periodo (fecha de nacimiento de la unidad) · RF-28: agrupación por modelo, línea o turno
  async getDistribucionCalidad(filtros: {
    id_linea?: number;
    id_turno?: number;
    id_modelo?: number;
    id_orden?: number;
    fecha_desde?: string;
    fecha_hasta?: string;
    agrupar_por?: 'modelo' | 'linea' | 'turno';
  }) {
    const conditions: string[] = [];
    const params: any[] = [];
    const agregar = (condicion: string, valor: unknown) => {
      params.push(valor);
      conditions.push(condicion.replace('?', `$${params.length}`));
    };

    if (filtros.id_linea) agregar('u.id_linea = ?', filtros.id_linea);
    if (filtros.id_turno) agregar('u.id_turno = ?', filtros.id_turno);
    if (filtros.id_modelo) agregar('u.id_modelo = ?', filtros.id_modelo);
    if (filtros.id_orden) agregar('u.id_orden = ?', filtros.id_orden);
    if (filtros.fecha_desde) agregar('DATE(u.fecha_creacion) >= ?::date', filtros.fecha_desde);
    if (filtros.fecha_hasta) agregar('DATE(u.fecha_creacion) <= ?::date', filtros.fecha_hasta);

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const conteos = `
        COUNT(*) FILTER (WHERE u.id_estado_calidad = 1) as aprobadas,
        COUNT(*) FILTER (WHERE u.id_estado_calidad = 2) as en_retrabajo,
        COUNT(*) FILTER (WHERE u.id_estado_calidad = 3) as en_retencion,
        COUNT(*) FILTER (WHERE u.id_estado_calidad = 4) as scrap,
        COUNT(*) FILTER (WHERE u.id_estado_calidad IS NULL) as pendientes,
        COUNT(*) as total_unidades`;
    const resumir = (row: any) => {
      const total = Number(row.total_unidades || 0);
      const rechazadas = Number(row.en_retrabajo || 0) + Number(row.en_retencion || 0) + Number(row.scrap || 0);
      return {
        aprobadas: Number(row.aprobadas || 0),
        en_retrabajo: Number(row.en_retrabajo || 0),
        en_retencion: Number(row.en_retencion || 0),
        scrap: Number(row.scrap || 0),
        pendientes: Number(row.pendientes || 0),
        total_unidades: total,
        porcentaje_rechazo: total > 0 ? Number(((rechazadas / total) * 100).toFixed(2)) : 0,
      };
    };

    if (filtros.agrupar_por) {
      const grupos = {
        modelo: { id: 'u.id_modelo', join: 'JOIN modelos g ON g.id = u.id_modelo', nombre: 'g.nombre_modelo' },
        linea: { id: 'u.id_linea', join: 'JOIN lineas g ON g.id = u.id_linea', nombre: 'g.nombre_linea' },
        turno: { id: 'u.id_turno', join: 'JOIN turnos g ON g.id = u.id_turno', nombre: 'g.nombre_turno' },
      }[filtros.agrupar_por];
      const res = await pool.query(
        `SELECT ${grupos.id} AS id_grupo, ${grupos.nombre} AS nombre_grupo, ${conteos}
         FROM unidades u ${grupos.join}
         ${whereClause}
         GROUP BY ${grupos.id}, ${grupos.nombre}
         ORDER BY ${grupos.id};`,
        params
      );
      return res.rows.map((r: any) => ({ id_grupo: Number(r.id_grupo), nombre_grupo: r.nombre_grupo, ...resumir(r) }));
    }

    const res = await pool.query(`SELECT ${conteos} FROM unidades u ${whereClause};`, params);
    return resumir(res.rows[0] || {});
  }

  // RF-26 / RF-06: producción real contra objetivo por fecha, turno, línea y modelo (y desglose por orden)
  // Cumplimiento = piezas liberadas por Calidad ÷ objetivo (decisión de B5)
  async getProduccionVsObjetivo(filtros: {
    fecha_desde?: string;
    fecha_hasta?: string;
    id_linea?: number;
    id_turno?: number;
    id_modelo?: number;
    id_orden?: number;
  }) {
    const params: any[] = [];
    const p = (v: unknown) => {
      params.push(v);
      return `$${params.length}`;
    };
    const desde = filtros.fecha_desde ? p(filtros.fecha_desde) : null;
    const hasta = filtros.fecha_hasta ? p(filtros.fecha_hasta) : null;
    const rango = (col: string) =>
      [desde ? `${col} >= ${desde}::date` : null, hasta ? `${col} <= ${hasta}::date` : null].filter(Boolean).join(' AND ') || 'TRUE';
    const dims: string[] = [];
    if (filtros.id_linea) dims.push(`k.id_linea = ${p(filtros.id_linea)}`);
    if (filtros.id_turno) dims.push(`k.id_turno = ${p(filtros.id_turno)}`);
    if (filtros.id_modelo) dims.push(`k.id_modelo = ${p(filtros.id_modelo)}`);
    const orden = filtros.id_orden ? p(filtros.id_orden) : null;
    const filtroOrden = (col: string) => (orden ? `${col} = ${orden}` : 'TRUE');

    const filas = await pool.query(
      `WITH ens AS (
         SELECT e.fecha_produccion AS fecha, e.id_turno, e.id_linea, o.id_modelo, SUM(e.cantidad)::int AS ensambladas
         FROM ensamble e JOIN ordenes o ON o.id = e.id_orden
         WHERE ${rango('e.fecha_produccion')} AND ${filtroOrden('e.id_orden')}
         GROUP BY 1, 2, 3, 4
       ), prb AS (
         SELECT DATE(pf.fecha_hora) AS fecha, pf.id_turno, pf.id_linea, o.id_modelo,
                COUNT(*) FILTER (WHERE pf.id_prueba_origen IS NULL)::int AS probadas
         FROM prueba_funcional pf JOIN ordenes o ON o.id = pf.id_orden
         WHERE ${rango('DATE(pf.fecha_hora)')} AND ${filtroOrden('pf.id_orden')}
         GROUP BY 1, 2, 3, 4
       ), lib AS (
         SELECT DATE(u.fecha_creacion) AS fecha, u.id_turno, u.id_linea, u.id_modelo,
                COUNT(*) FILTER (WHERE u.id_estado_calidad = 1)::int AS liberadas,
                COUNT(*) FILTER (WHERE u.id_estado_calidad = 4)::int AS scrap
         FROM unidades u
         WHERE ${rango('DATE(u.fecha_creacion)')} AND ${filtroOrden('u.id_orden')}
         GROUP BY 1, 2, 3, 4
       ), obj AS (
         SELECT fecha, id_turno, id_linea, id_modelo, SUM(cantidad_objetivo)::int AS objetivo
         FROM objetivos
         WHERE ${rango('fecha')}
         GROUP BY 1, 2, 3, 4
       ), claves AS (
         SELECT fecha, id_turno, id_linea, id_modelo FROM ens
         UNION SELECT fecha, id_turno, id_linea, id_modelo FROM prb
         UNION SELECT fecha, id_turno, id_linea, id_modelo FROM lib
         UNION SELECT fecha, id_turno, id_linea, id_modelo FROM obj
       )
       SELECT TO_CHAR(k.fecha, 'YYYY-MM-DD') AS fecha, k.id_turno, t.nombre_turno, k.id_linea, l.nombre_linea,
              k.id_modelo, m.nombre_modelo,
              obj.objetivo,
              COALESCE(ens.ensambladas, 0) AS ensambladas,
              COALESCE(prb.probadas, 0) AS probadas,
              COALESCE(lib.liberadas, 0) AS liberadas,
              COALESCE(lib.scrap, 0) AS scrap
       FROM claves k
       JOIN turnos t ON t.id = k.id_turno
       JOIN lineas l ON l.id = k.id_linea
       JOIN modelos m ON m.id = k.id_modelo
       LEFT JOIN ens ON ens.fecha = k.fecha AND ens.id_turno = k.id_turno AND ens.id_linea = k.id_linea AND ens.id_modelo = k.id_modelo
       LEFT JOIN prb ON prb.fecha = k.fecha AND prb.id_turno = k.id_turno AND prb.id_linea = k.id_linea AND prb.id_modelo = k.id_modelo
       LEFT JOIN lib ON lib.fecha = k.fecha AND lib.id_turno = k.id_turno AND lib.id_linea = k.id_linea AND lib.id_modelo = k.id_modelo
       LEFT JOIN obj ON obj.fecha = k.fecha AND obj.id_turno = k.id_turno AND obj.id_linea = k.id_linea AND obj.id_modelo = k.id_modelo
       ${dims.length ? `WHERE ${dims.join(' AND ')}` : ''}
       ORDER BY k.fecha DESC, k.id_linea, k.id_turno, k.id_modelo;`,
      params
    );

    // El desglose por orden usa su propia lista de parámetros (PostgreSQL exige usar todos los que recibe)
    const params2: any[] = [];
    const p2 = (v: unknown) => {
      params2.push(v);
      return `$${params2.length}`;
    };
    const desde2 = filtros.fecha_desde ? p2(filtros.fecha_desde) : null;
    const hasta2 = filtros.fecha_hasta ? p2(filtros.fecha_hasta) : null;
    const rango2 = (col: string) =>
      [desde2 ? `${col} >= ${desde2}::date` : null, hasta2 ? `${col} <= ${hasta2}::date` : null].filter(Boolean).join(' AND ') || 'TRUE';
    const orden2 = filtros.id_orden ? p2(filtros.id_orden) : null;
    const filtroOrden2 = (col: string) => (orden2 ? `${col} = ${orden2}` : 'TRUE');
    const porOrden = await pool.query(
      `SELECT o.id AS id_orden, o.folio, o.id_modelo, m.nombre_modelo, o.id_linea_asignada AS id_linea,
              (SELECT COALESCE(SUM(e.cantidad), 0) FROM ensamble e WHERE e.id_orden = o.id AND ${rango2('e.fecha_produccion')})::int AS ensambladas,
              (SELECT COUNT(*) FROM prueba_funcional pf WHERE pf.id_orden = o.id AND pf.id_prueba_origen IS NULL AND ${rango2('DATE(pf.fecha_hora)')})::int AS probadas,
              (SELECT COUNT(*) FROM unidades u WHERE u.id_orden = o.id AND u.id_estado_calidad = 1 AND ${rango2('DATE(u.fecha_creacion)')})::int AS liberadas,
              o.cantidad
       FROM ordenes o JOIN modelos m ON m.id = o.id_modelo
       WHERE ${filtroOrden2('o.id')}
         ${filtros.id_linea ? `AND o.id_linea_asignada = ${p2(filtros.id_linea)}` : ''}
         ${filtros.id_modelo ? `AND o.id_modelo = ${p2(filtros.id_modelo)}` : ''}
         AND EXISTS (SELECT 1 FROM ensamble e WHERE e.id_orden = o.id AND ${rango2('e.fecha_produccion')})
       ORDER BY o.id;`,
      params2
    );

    const cumplimiento = (lib: number, obj: number | null) => (obj ? Number(((lib / obj) * 100).toFixed(1)) : null);
    return {
      filas: filas.rows.map((r: any) => ({
        ...r,
        id_turno: Number(r.id_turno),
        id_linea: Number(r.id_linea),
        id_modelo: Number(r.id_modelo),
        objetivo: r.objetivo === null ? null : Number(r.objetivo),
        ensambladas: Number(r.ensambladas),
        probadas: Number(r.probadas),
        liberadas: Number(r.liberadas),
        scrap: Number(r.scrap),
        cumplimiento_pct: cumplimiento(Number(r.liberadas), r.objetivo === null ? null : Number(r.objetivo)),
      })),
      por_orden: porOrden.rows.map((r: any) => ({
        ...r,
        id_orden: Number(r.id_orden),
        ensambladas: Number(r.ensambladas),
        probadas: Number(r.probadas),
        liberadas: Number(r.liberadas),
      })),
    };
  }

  // RF-14 / RF-15 / RF-28 / P-33 / BD-05 / BD-06:
  // Top de defectos (Pareto) con las 4 categorías oficiales y filtros por modelo, línea, turno, orden y disposición
  async getParetoDefectos(filtros: {
    id_modelo?: number;
    id_linea?: number;
    id_turno?: number;
    id_orden?: number;
    id_estado_resultado?: number;
    fecha_desde?: string;
    fecha_hasta?: string;
  }) {
    const conditions: string[] = [];
    const params: any[] = [];

    // RF-15 / RF-28: filtro por periodo (fecha en que se registró el defecto)
    if (filtros.fecha_desde) {
      params.push(filtros.fecha_desde);
      conditions.push(`t.fecha >= $${params.length}::date`);
    }
    if (filtros.fecha_hasta) {
      params.push(filtros.fecha_hasta);
      conditions.push(`t.fecha <= $${params.length}::date`);
    }

    if (filtros.id_modelo) {
      params.push(filtros.id_modelo);
      conditions.push(`t.id_modelo = $${params.length}`);
    }
    if (filtros.id_linea) {
      params.push(filtros.id_linea);
      conditions.push(`t.id_linea = $${params.length}`);
    }
    if (filtros.id_turno) {
      params.push(filtros.id_turno);
      conditions.push(`t.id_turno = $${params.length}`);
    }
    if (filtros.id_orden) {
      params.push(filtros.id_orden);
      conditions.push(`t.id_orden = $${params.length}`);
    }
    if (filtros.id_estado_resultado) {
      params.push(filtros.id_estado_resultado);
      conditions.push(`t.id_estado_resultado = $${params.length}`);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const query = `
      WITH todos_defectos AS (
        -- 1. Defectos de inspección de calidad
        SELECT ddu.id_defecto, u.id_modelo, u.id_linea, u.id_turno, u.id_orden, ic.id_estado_resultado, 1 as cantidad, DATE(ic.fecha_inspeccion) as fecha
        FROM detalle_defectos_unidad ddu
        JOIN inspecciones_calidad ic ON ddu.id_inspeccion = ic.id
        JOIN unidades u ON ic.id_unidad = u.id
        JOIN ordenes o ON u.id_orden = o.id

        UNION ALL

        -- 2. Defectos de prueba funcional (BD-05: prueba_defectos)
        SELECT pd.id_defecto, o.id_modelo, pf.id_linea, pf.id_turno, pf.id_orden, NULL::int as id_estado_resultado, 1 as cantidad, DATE(pf.fecha_hora) as fecha
        FROM prueba_defectos pd
        JOIN prueba_funcional pf ON pd.id_prueba = pf.id
        JOIN ordenes o ON pf.id_orden = o.id

        UNION ALL

        -- 3. Defectos de ensamble (BD-06: defectos_ensamble)
        SELECT de.id_defecto, o.id_modelo, e.id_linea, e.id_turno, e.id_orden, NULL::int as id_estado_resultado, de.cantidad, DATE(de.fecha_hora) as fecha
        FROM defectos_ensamble de
        JOIN ensamble e ON de.id_ensamble = e.id
        JOIN ordenes o ON e.id_orden = o.id
      )
      SELECT cd.id as id_defecto,
             cd.categoria,
             cd.descripcion,
             cd.severidad,
             COALESCE(SUM(t.cantidad), 0) as total_incidencias
      FROM todos_defectos t
      JOIN catalogo_defectos cd ON t.id_defecto = cd.id
      ${whereClause}
      GROUP BY cd.id, cd.categoria, cd.descripcion, cd.severidad
      ORDER BY total_incidencias DESC;
    `;
    const res = await pool.query(query, params);
    const totalGlobal = res.rows.reduce((acc, r) => acc + Number(r.total_incidencias), 0);

    return res.rows.map((r) => ({
      ...r,
      total_incidencias: Number(r.total_incidencias),
      porcentaje: totalGlobal > 0 ? Number(((Number(r.total_incidencias) / totalGlobal) * 100).toFixed(2)) : 0,
    }));
  }

  // RF-24: Cajas preparadas (abiertas), pendientes de embarcar (cerradas sin embarque) y embarcadas por cliente
  async getCajasPorCliente() {
    const query = `
      SELECT cli.id as id_cliente,
             cli.nombre_cliente,
             COUNT(c.id) FILTER (WHERE c.estado = 'Abierta')::int as cajas_en_preparacion,
             COUNT(c.id) FILTER (WHERE c.estado = 'Cerrada' AND ec.id IS NULL)::int as cajas_pendientes_embarque,
             COUNT(c.id) FILTER (WHERE c.estado = 'Cerrada' AND ec.id IS NOT NULL AND emb.estado <> 'Despachado')::int as cajas_en_embarque_programado,
             COUNT(c.id) FILTER (WHERE c.estado = 'Cerrada' AND ec.id IS NOT NULL AND emb.estado = 'Despachado')::int as cajas_embarcadas,
             COUNT(c.id)::int as total_cajas
      FROM clientes cli
      LEFT JOIN cajas c ON cli.id = c.id_cliente
      LEFT JOIN embarque_caja ec ON c.id = ec.id_caja AND ec.fecha_retiro IS NULL
      LEFT JOIN embarque emb ON ec.id_embarque = emb.id
      GROUP BY cli.id, cli.nombre_cliente
      ORDER BY cli.id ASC;
    `;
    const res = await pool.query(query);
    return res.rows;
  }
}