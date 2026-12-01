import { EnsambleRepository } from '../repositories/ensamble.repository.js';
import { OrdenesRepository } from '../repositories/ordenes.repository.js';
import { pool } from '../config/db.js';
import { errorConEstado } from '../utils/errores.js';
import { registrarAuditoria } from '../utils/auditoria.js';

export class EnsambleService {
  constructor(
    private repo = new EnsambleRepository(),
    private ordenesRepo = new OrdenesRepository()
  ) {}

  async registrarConteo(data: {
    id_orden: number;
    id_linea: number;
    id_turno: number;
    id_operador: number;
    cantidad: number;
  }) {
    if (!data.cantidad || data.cantidad <= 0) {
      throw errorConEstado('La cantidad de piezas ensambladas debe ser mayor a 0.', 400);
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      // DOC-09 / F-02: la orden queda bloqueada para que dos conteos simultáneos no rebasen su cantidad
      const ordenRes = await client.query(
        'SELECT id, folio, cantidad, estado, id_linea_asignada FROM ordenes WHERE id = $1 FOR UPDATE',
        [data.id_orden]
      );
      const orden = ordenRes.rows[0];
      if (!orden) {
        throw errorConEstado(`La orden de producción con ID ${data.id_orden} no existe.`, 404);
      }

      // F-02 / D5: solo órdenes asignadas a la línea de la sesión
      if (orden.id_linea_asignada === null || orden.id_linea_asignada === undefined) {
        throw errorConEstado(`La orden ${orden.folio} todavía no está asignada a una línea.`, 400);
      }
      if (Number(orden.id_linea_asignada) !== Number(data.id_linea)) {
        throw errorConEstado(
          `Violación de línea (F-02): La orden ${orden.folio} está asignada a la Línea ${orden.id_linea_asignada}, no a la Línea ${data.id_linea}.`,
          400
        );
      }
      if (orden.estado === 'Cancelada' || orden.estado === 'Completada') {
        throw errorConEstado(`La orden ${orden.folio} está ${orden.estado}; no admite más ensamble.`, 400);
      }

      // F-02 / RF-33: no se ensambla más que lo pendiente de la orden
      const sumaRes = await client.query('SELECT COALESCE(SUM(cantidad), 0)::int AS total FROM ensamble WHERE id_orden = $1', [data.id_orden]);
      const yaEnsambladas = Number(sumaRes.rows[0].total);
      const pendiente = Number(orden.cantidad) - yaEnsambladas;
      if (data.cantidad > pendiente) {
        throw errorConEstado(
          `La orden ${orden.folio} solo tiene ${Math.max(pendiente, 0)} pieza(s) pendientes de ensamblar (cantidad ${orden.cantidad}, ya ensambladas ${yaEnsambladas}).`,
          400
        );
      }

      const registro = await this.repo.registrarConteo(
        {
          id_orden: data.id_orden,
          id_linea: data.id_linea,
          id_turno: data.id_turno,
          id_operador: data.id_operador,
          cantidad: data.cantidad,
          id_usuario_registro: data.id_operador,
        },
        client
      );

      // RF-02: con el primer ensamble la orden pasa a "En Proceso"
      if (orden.estado === 'Programada' || orden.estado === 'Asignada') {
        await client.query(`UPDATE ordenes SET estado = 'En Proceso' WHERE id = $1`, [data.id_orden]);
        await client.query(
          `INSERT INTO historial_ordenes (id_orden, id_usuario, accion, estado_anterior, estado_nuevo, comentario)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [data.id_orden, data.id_operador, 'Inicio de producción', orden.estado, 'En Proceso', 'Primer conteo de ensamble']
        );
      }

      // Auditoría automática en bitácora (RN-12)
      await registrarAuditoria(client, {
        id_usuario: data.id_operador,
        modulo: 'Ensamble',
        accion: 'Registro de conteo de producción',
        entidad: 'ensamble',
        id_registro: registro.id,
        despues: JSON.stringify({ cantidad: data.cantidad, id_orden: data.id_orden }),
        motivo: 'Conteo de piezas terminadas en línea',
      });

      await client.query('COMMIT');

      return {
        ok: true,
        mensaje: `Se registraron exitosamente ${data.cantidad} piezas ensambladas para la orden ${orden.folio}.`,
        data: registro,
      };
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async getHistorialReciente(idLinea?: number, limit = 20) {
    return this.repo.getHistorialReciente(idLinea, limit);
  }

  async getDefectosRecientes(idLinea?: number, limit = 50) {
    return this.repo.getDefectosRecientes(idLinea, limit);
  }

  // DOC-10: el defecto se liga a un conteo de su propia orden y no supera lo ensamblado
  async registrarDefecto(data: {
    id_orden?: number;
    id_ensamble?: number;
    id_defecto: number;
    etapa?: string;
    cantidad: number;
    motivo: string;
    id_usuario: number;
  }) {
    let ensamble: { id: number; id_orden: number } | null = null;
    if (data.id_ensamble) {
      ensamble = await this.repo.getEnsambleById(data.id_ensamble);
      if (!ensamble) throw errorConEstado(`El registro de ensamble ${data.id_ensamble} no existe.`, 404);
      if (data.id_orden && Number(ensamble.id_orden) !== Number(data.id_orden)) {
        throw errorConEstado('El registro de ensamble indicado pertenece a otra orden.', 400);
      }
    } else if (data.id_orden) {
      ensamble = await this.repo.ultimoEnsambleDeOrden(data.id_orden);
      if (!ensamble) throw errorConEstado('La orden no tiene ensamble registrado; registre primero el conteo.', 400);
    } else {
      throw errorConEstado('Indique la orden a la que pertenece el defecto.', 400);
    }

    if (!(await this.repo.defectoExiste(data.id_defecto))) {
      throw errorConEstado('El defecto indicado no existe en el catálogo.', 400);
    }

    const cantidad = data.cantidad || 1;
    const { ensambladas, con_defecto } = await this.repo.totalesOrden(Number(ensamble.id_orden));
    if (con_defecto + cantidad > ensambladas) {
      throw errorConEstado(
        `La orden tiene ${ensambladas} pieza(s) ensambladas y ya hay ${con_defecto} con defecto registrado; no se pueden registrar ${cantidad} más.`,
        400
      );
    }

    return this.repo.registrarDefecto({
      id_ensamble: ensamble.id,
      id_defecto: data.id_defecto,
      etapa: data.etapa,
      cantidad,
      motivo: data.motivo,
      id_usuario_registro: data.id_usuario,
    });
  }
}

