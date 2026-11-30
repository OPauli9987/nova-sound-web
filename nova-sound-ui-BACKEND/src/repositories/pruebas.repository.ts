import { pool } from '../config/db.js';
import type { PruebaFuncional, Unidad } from '../types/index.js';

export class PruebasRepository {
  async generarSiguienteNumeroSerie(nombreModelo: string): Promise<string> {
    const now = new Date();
    const yearMonth = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}`;
    const prefix = `NS-${nombreModelo.replace('NS-', '')}-${yearMonth}-`;

    const query = `
      SELECT numero_serie 
      FROM unidades 
      WHERE numero_serie LIKE $1 
      ORDER BY id DESC 
      LIMIT 1;
    `;
    const res = await pool.query(query, [`${prefix}%`]);

    let nextSeq = 1;
    if (res.rows.length > 0) {
      const lastSerial = res.rows[0].numero_serie as string;
      const parts = lastSerial.split('-');
      const lastNum = parseInt(parts[parts.length - 1], 10);
      if (!isNaN(lastNum)) {
        nextSeq = lastNum + 1;
      }
    }

    return `${prefix}${String(nextSeq).padStart(4, '0')}`;
  }

  // BD-03 / BD-04: prueba_funcional sin columna de serie; la serie vive en unidades ligada por id_prueba UNIQUE
  async registrarPrueba(client: any, data: {
    id_orden: number;
    id_linea: number;
    id_turno: number;
    id_usuario: number;
    valida_encendido: boolean;
    valida_audio: boolean;
    valida_carga: boolean;
    valida_bluetooth: boolean;
    estado_prueba: 'Aprobada' | 'Reprobada';
    id_prueba_origen?: number | null;
  }): Promise<PruebaFuncional> {
    const query = `
      INSERT INTO prueba_funcional (
        id_orden, id_linea, id_turno, id_usuario,
        valida_encendido, valida_audio, valida_carga, valida_bluetooth,
        estado_prueba, id_prueba_origen
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
      RETURNING *;
    `;
    const values = [
      data.id_orden,
      data.id_linea,
      data.id_turno,
      data.id_usuario,
      data.valida_encendido,
      data.valida_audio,
      data.valida_carga,
      data.valida_bluetooth,
      data.estado_prueba,
      data.id_prueba_origen ?? null,
    ];
    const res = await client.query(query, values);
    return res.rows[0];
  }

  // RF-33: piezas ensambladas de la orden y unidades distintas ya probadas (primeras pruebas)
  async avanceOrden(client: any, idOrden: number): Promise<{ ensambladas: number; primeras_pruebas: number }> {
    const res = await client.query(
      `SELECT
         (SELECT COALESCE(SUM(cantidad), 0) FROM ensamble WHERE id_orden = $1)::int AS ensambladas,
         (SELECT COUNT(*) FROM prueba_funcional WHERE id_orden = $1 AND id_prueba_origen IS NULL)::int AS primeras_pruebas`,
      [idOrden]
    );
    return res.rows[0];
  }

  // CASO-02: prueba reprobada que se va a repetir (bloqueada hasta terminar la transacción)
  async buscarPruebaOrigen(client: any, idPrueba: number) {
    const res = await client.query(
      `SELECT pf.id, pf.id_orden, pf.estado_prueba,
              EXISTS (SELECT 1 FROM prueba_funcional r WHERE r.id_prueba_origen = pf.id) AS ya_reprobada
       FROM prueba_funcional pf
       WHERE pf.id = $1
       FOR UPDATE OF pf`,
      [idPrueba]
    );
    return res.rows[0] || null;
  }

  // CASO-02: reprobadas de la orden que todavía no tienen re-prueba
  async getReprobadasPendientes(idOrden: number) {
    const res = await pool.query(
      `SELECT pf.id, pf.fecha_hora, pf.valida_encendido, pf.valida_audio, pf.valida_carga, pf.valida_bluetooth,
              cd.descripcion AS defecto
       FROM prueba_funcional pf
       LEFT JOIN prueba_defectos pd ON pd.id_prueba = pf.id
       LEFT JOIN catalogo_defectos cd ON cd.id = pd.id_defecto
       WHERE pf.id_orden = $1
         AND pf.estado_prueba = 'Reprobada'
         AND NOT EXISTS (SELECT 1 FROM prueba_funcional r WHERE r.id_prueba_origen = pf.id)
       ORDER BY pf.id ASC`,
      [idOrden]
    );
    return res.rows;
  }

  // BD-05 / RF-11: Tabla prueba_defectos con FK al catálogo
  async registrarDefectoPrueba(client: any, data: {
    id_prueba: number;
    id_defecto: number;
    id_usuario: number;
    descripcion?: string;
  }) {
    const query = `
      INSERT INTO prueba_defectos (id_prueba, id_defecto, id_usuario, descripcion)
      VALUES ($1, $2, $3, $4)
      RETURNING *;
    `;
    const res = await client.query(query, [
      data.id_prueba,
      data.id_defecto,
      data.id_usuario,
      data.descripcion || 'Falla detectada en estación de prueba funcional',
    ]);
    return res.rows[0];
  }

  // BD-08 / RN-01 / RN-03 / RN-04: La unidad nace aquí con id_prueba UNIQUE y id_estado_calidad NULL (Pendiente de inspección en Calidad)
  async crearUnidadDesdePrueba(client: any, data: {
    id_prueba: number;
    id_orden: number;
    id_linea: number;
    id_turno: number;
    numero_serie: string;
    id_estado_calidad?: number | null;
    id_modelo: number;
    id_color: number;
  }): Promise<Unidad> {
    const query = `
      INSERT INTO unidades (
        id_prueba, id_orden, id_linea, id_turno, numero_serie, id_estado_calidad, id_caja, id_modelo, id_color
      )
      VALUES ($1, $2, $3, $4, $5, $6, NULL, $7, $8)
      RETURNING *;
    `;
    const res = await client.query(query, [
      data.id_prueba,
      data.id_orden,
      data.id_linea,
      data.id_turno,
      data.numero_serie,
      data.id_estado_calidad ?? null,
      data.id_modelo,
      data.id_color,
    ]);
    return res.rows[0];
  }

  async getRecientes(limit = 20) {
    const query = `
      SELECT pf.*, 
             un.numero_serie,
             o.folio as folio_orden,
             m.nombre_modelo,
             col.nombre_color,
             u.nombre_completo as nombre_operador
      FROM prueba_funcional pf
      LEFT JOIN unidades un ON un.id_prueba = pf.id
      JOIN ordenes o ON pf.id_orden = o.id
      JOIN modelos m ON o.id_modelo = m.id
      JOIN colores col ON o.id_color = col.id
      JOIN usuarios u ON pf.id_usuario = u.id
      ORDER BY pf.id DESC
      LIMIT $1;
    `;
    const res = await pool.query(query, [limit]);
    return res.rows;
  }
}
