import { pool } from '../config/db.js';
import { PruebasRepository } from '../repositories/pruebas.repository.js';
import { OrdenesRepository } from '../repositories/ordenes.repository.js';
import { EstadosCalidadEnum } from '../types/index.js';
import { errorConEstado } from '../utils/errores.js';

// RN-03: candado de transacción para que dos pruebas simultáneas no calculen la misma serie
const CANDADO_SERIE = 4_030_001;

export class PruebasService {
  constructor(
    private repo = new PruebasRepository(),
    private ordenesRepo = new OrdenesRepository(),
    private dbPool: any = pool
  ) {}

  async evaluarPrueba(data: {
    id_orden: number;
    id_linea: number;
    id_turno: number;
    id_operador: number;
    valida_encendido: boolean;
    valida_audio: boolean;
    valida_carga: boolean;
    valida_bluetooth: boolean;
    id_defecto?: number;
    descripcion_defecto?: string;
    id_prueba_origen?: number;
  }) {
    const orden = await this.ordenesRepo.getById(data.id_orden);
    if (!orden) {
      const err = new Error(`La orden de trabajo con ID ${data.id_orden} no existe.`);
      (err as any).statusCode = 404;
      throw err;
    }

    const aprobado =
      data.valida_encendido &&
      data.valida_audio &&
      data.valida_carga &&
      data.valida_bluetooth;

    // F-04 / RF-11 / BD-05: Si falla, es obligatorio registrar el defecto del catálogo en prueba_defectos
    if (!aprobado && !data.id_defecto) {
      const err = new Error('Violación de Calidad (RF-11): Cuando una prueba funcional falla, se debe especificar el defecto correspondiente del catálogo.');
      (err as any).statusCode = 400;
      throw err;
    }

    // F-02 / RF-33: se prueban piezas de una orden de la línea de la sesión y que no esté cancelada ni completada
    if (Number(orden.id_linea_asignada) !== Number(data.id_linea)) {
      throw errorConEstado(`La orden ${orden.folio} no está asignada a la Línea ${data.id_linea}.`, 400);
    }
    if (orden.estado === 'Cancelada' || orden.estado === 'Completada') {
      throw errorConEstado(`La orden ${orden.folio} está ${orden.estado}; no admite más pruebas.`, 400);
    }

    const client = await this.dbPool.connect();

    try {
      await client.query('BEGIN');
      // RN-03 / RF-33: candado de transacción (serie única y conteo de piezas por probar); se libera en COMMIT/ROLLBACK
      await client.query('SELECT pg_advisory_xact_lock($1)', [CANDADO_SERIE]);

      if (data.id_prueba_origen) {
        // CASO-02: una re-prueba repite una prueba reprobada de la misma orden, una sola vez
        const origen = await this.repo.buscarPruebaOrigen(client, data.id_prueba_origen);
        if (!origen || Number(origen.id_orden) !== Number(data.id_orden) || origen.estado_prueba !== 'Reprobada') {
          throw errorConEstado('La re-prueba debe referirse a una prueba reprobada de la misma orden.', 400);
        }
        if (origen.ya_reprobada) {
          throw errorConEstado('Esa prueba reprobada ya fue re-probada.', 409);
        }
      } else {
        // RF-33: no se prueban más piezas (unidades distintas) que las ensambladas
        const avance = await this.repo.avanceOrden(client, data.id_orden);
        if (Number(avance.primeras_pruebas) >= Number(avance.ensambladas)) {
          throw errorConEstado(
            `No hay piezas ensambladas pendientes de probar en la orden ${orden.folio} (ensambladas ${avance.ensambladas}, ya probadas ${avance.primeras_pruebas}). Si es una re-prueba, indique la prueba reprobada.`,
            400
          );
        }
      }

      if (aprobado) {
        // F-04 / RN-04 / BD-03 / BD-08: La serie NACE en unidades apuntando a la prueba aprobada (id_prueba UNIQUE)
        const nombreModelo = orden.nombre_modelo || 'NS-PRO';
        const numeroSerie = await this.repo.generarSiguienteNumeroSerie(nombreModelo);

        const prueba = await this.repo.registrarPrueba(client, {
          id_orden: data.id_orden,
          id_linea: data.id_linea,
          id_turno: data.id_turno,
          id_usuario: data.id_operador,
          // RF-09: se guarda lo que llegó (aquí los 4 llegaron en verdadero)
          valida_encendido: data.valida_encendido,
          valida_audio: data.valida_audio,
          valida_carga: data.valida_carga,
          valida_bluetooth: data.valida_bluetooth,
          estado_prueba: 'Aprobada',
          id_prueba_origen: data.id_prueba_origen ?? null,
        });

        // RN-01 / F-04 / F-05 / F-07: La unidad nace con id_estado_calidad = null (Pendiente de inspección de Calidad).
        // Solo podrá empacarse una vez que Calidad registre su dictamen como 'Aprobada' (id_estado_calidad = 1).
        const unidadCreada = await this.repo.crearUnidadDesdePrueba(client, {
          id_prueba: prueba.id,
          id_orden: data.id_orden,
          id_linea: data.id_linea,
          id_turno: data.id_turno,
          numero_serie: numeroSerie,
          id_estado_calidad: null,
          // RN-03: la unidad guarda el modelo y color con que nació
          id_modelo: orden.id_modelo,
          id_color: orden.id_color,
        });

        await client.query('COMMIT');

        return {
          ok: true,
          aprobado: true,
          numero_serie: numeroSerie,
          mensaje: `Prueba funcional aprobada. Se emitió la serie única ${numeroSerie} (pendiente de liberación por Calidad).`,
          unidad: unidadCreada,
        };
      } else {
        // F-04 / BD-03 / BD-05: Si falla, se guarda la prueba reprobada (sin serie) y su defecto en prueba_defectos
        const prueba = await this.repo.registrarPrueba(client, {
          id_orden: data.id_orden,
          id_linea: data.id_linea,
          id_turno: data.id_turno,
          id_usuario: data.id_operador,
          valida_encendido: data.valida_encendido,
          valida_audio: data.valida_audio,
          valida_carga: data.valida_carga,
          valida_bluetooth: data.valida_bluetooth,
          estado_prueba: 'Reprobada',
          id_prueba_origen: data.id_prueba_origen ?? null,
        });

        if (data.id_defecto) {
          await this.repo.registrarDefectoPrueba(client, {
            id_prueba: prueba.id,
            id_defecto: data.id_defecto,
            id_usuario: data.id_operador,
            descripcion: data.descripcion_defecto,
          });
        }

        await client.query('COMMIT');

        return {
          ok: true,
          aprobado: false,
          numero_serie: null,
          mensaje: 'Prueba funcional reprobada. Falla registrada en catálogo de defectos (sin serie emitida).',
        };
      }
    } catch (err: any) {
      await client.query('ROLLBACK');
      // RF-11: defecto que no está en el catálogo (llave foránea) → mensaje claro
      if (err?.code === '23503' && String(err?.message || '').includes('prueba_defectos')) {
        const e = new Error('El defecto indicado no existe en el catálogo.');
        (e as any).statusCode = 400;
        throw e;
      }
      throw err;
    } finally {
      client.release();
    }
  }

  async getRecientes(limit = 20) {
    return this.repo.getRecientes(limit);
  }

  async getReprobadasPendientes(idOrden: number) {
    return this.repo.getReprobadasPendientes(idOrden);
  }
}
