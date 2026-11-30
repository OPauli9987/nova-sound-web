import { UnidadesRepository } from '../repositories/unidades.repository.js';
import { EstadosCalidadEnum } from '../types/index.js';

const { APROBADA, EN_RETRABAJO, EN_RETENCION, SCRAP } = EstadosCalidadEnum;

// RN-13: desde cada estado, a cuáles se puede pasar (sin dictamen previo se permite cualquiera; Scrap es final)
const TRANSICIONES_CALIDAD: Record<number, number[]> = {
  [EN_RETRABAJO]: [APROBADA, EN_RETENCION, SCRAP],
  [EN_RETENCION]: [APROBADA, EN_RETRABAJO, SCRAP],
  [APROBADA]: [EN_RETENCION, EN_RETRABAJO],
  [SCRAP]: [],
};

// RF-12: estos dictámenes deben indicar al menos un defecto
const ESTADOS_CON_DEFECTO: number[] = [EN_RETRABAJO, EN_RETENCION, SCRAP];

function errorConEstado(mensaje: string, statusCode: number) {
  const err = new Error(mensaje);
  (err as any).statusCode = statusCode;
  return err;
}

export class UnidadesService {
  constructor(private repo = new UnidadesRepository()) {}

  // F-05 / F-06 / RN-13 / BD-09: Dictamen de Inspección de Calidad
  async dictaminarCalidad(payload: {
    numero_serie: string;
    id_estado_calidad: number;
    id_usuario: number;
    id_defectos?: number[];
    comentarios?: string;
    pruebas?: {
      valida_encendido: boolean;
      valida_audio: boolean;
      valida_carga: boolean;
      valida_bluetooth: boolean;
    };
    motivo?: string;
  }) {
    const serialLimpio = payload.numero_serie.trim().toUpperCase();
    const unidad = await this.repo.findByNumeroSerie(serialLimpio);

    if (!unidad) {
      const err = new Error(`No se encontró ninguna unidad con el número de serie ${serialLimpio}.`);
      (err as any).statusCode = 404;
      throw err;
    }

    // RNF-03: lo que ya salió de planta no cambia de estado
    if (unidad.embarcada) {
      throw errorConEstado(`La unidad ${serialLimpio} ya salió en un embarque despachado; su estado de calidad no se puede cambiar.`, 409);
    }

    const estadoMap: Record<number, string> = {
      0: 'Pendiente',
      [EstadosCalidadEnum.APROBADA]: 'Aprobada',
      [EstadosCalidadEnum.EN_RETRABAJO]: 'En retrabajo',
      [EstadosCalidadEnum.EN_RETENCION]: 'En retención',
      [EstadosCalidadEnum.SCRAP]: 'Scrap',
    };

    // RN-13: solo transiciones válidas
    const actual = unidad.id_estado_calidad ?? null;
    if (actual !== null) {
      const permitidos = TRANSICIONES_CALIDAD[actual] ?? [];
      if (!permitidos.includes(payload.id_estado_calidad)) {
        throw errorConEstado(
          actual === SCRAP
            ? `La unidad ${serialLimpio} está en Scrap; es un estado final y no admite otro dictamen.`
            : actual === payload.id_estado_calidad
              ? `La unidad ${serialLimpio} ya está en "${estadoMap[actual]}".`
              : `No se permite pasar de "${estadoMap[actual]}" a "${estadoMap[payload.id_estado_calidad]}".`,
          409
        );
      }
    }

    // RF-12: retrabajo, retención y scrap llevan al menos un defecto válido del catálogo
    const defectos = [...new Set(payload.id_defectos ?? [])];
    if (ESTADOS_CON_DEFECTO.includes(payload.id_estado_calidad) && defectos.length === 0) {
      throw errorConEstado(`Indique al menos un defecto para dictaminar "${estadoMap[payload.id_estado_calidad]}".`, 400);
    }
    if (defectos.length > 0 && (await this.repo.contarDefectosActivos(defectos)) !== defectos.length) {
      throw errorConEstado('Uno o más defectos indicados no existen en el catálogo.', 400);
    }

    // Si vienen pruebas opcionales en el payload, verificar consistencia
    if (payload.pruebas) {
      const todasLasPruebasPasaron =
        payload.pruebas.valida_encendido &&
        payload.pruebas.valida_audio &&
        payload.pruebas.valida_carga &&
        payload.pruebas.valida_bluetooth;

      if (payload.id_estado_calidad === EstadosCalidadEnum.APROBADA && !todasLasPruebasPasaron) {
        const err = new Error('Violación de calidad: No se puede aprobar una unidad con pruebas funcionales reprobadas.');
        (err as any).statusCode = 400;
        throw err;
      }
    }

    const estadoAnterior = (unidad.id_estado_calidad !== null ? estadoMap[unidad.id_estado_calidad] : null) || 'Pendiente';
    const estadoNuevo = estadoMap[payload.id_estado_calidad] || 'Desconocido';

    // 1. Guardar resultado de inspección formal en inspecciones_calidad (BD-09)
    const idInspeccion = await this.repo.insertInspeccion({
      id_unidad: unidad.id,
      id_inspector: payload.id_usuario,
      id_estado_resultado: payload.id_estado_calidad,
      comentarios: payload.comentarios || payload.motivo || 'Dictamen de calidad',
    });

    // 2. Asociar defectos del catálogo si se reportaron
    if (defectos.length > 0) {
      for (const idDefecto of defectos) {
        await this.repo.insertDefectoInspeccion(idInspeccion, idDefecto);
      }
    }

    // 3. Actualizar estado de la unidad
    await this.repo.updateEstadoCalidad(unidad.id, payload.id_estado_calidad);

    // 4. Registrar auditoría e historial de calidad (RN-12 / BD-15)
    await this.repo.insertHistorial({
      id_unidad: unidad.id,
      id_usuario: payload.id_usuario,
      estado_anterior: estadoAnterior,
      estado_nuevo: estadoNuevo,
      motivo: payload.motivo || payload.comentarios || 'Inspección en estación de calidad',
    });

    return {
      ok: true,
      numero_serie: serialLimpio,
      estado_anterior: estadoAnterior,
      estado_nuevo: estadoNuevo,
    };
  }

  // RF-25 / P-42: Consulta de Trazabilidad 360° por Número de Serie
  async getTrazabilidad(numeroSerie: string) {
    if (!numeroSerie || numeroSerie.trim().length < 3) {
      const err = new Error('El número de serie ingresado no es válido.');
      (err as any).statusCode = 400;
      throw err;
    }

    const trazabilidad = await this.repo.getTrazabilidadCompleta(numeroSerie);
    if (!trazabilidad) {
      const err = new Error(`No se encontró registro para la unidad con número de serie "${numeroSerie.trim().toUpperCase()}".`);
      (err as any).statusCode = 404;
      throw err;
    }

    return trazabilidad;
  }

  async getRecientes(limit = 10) {
    return this.repo.getRecientes(limit);
  }

  async getInspecciones(limit = 100) {
    return this.repo.getInspecciones(limit);
  }

  async getHistorial(limit = 10) {
    return this.repo.getHistorial(limit);
  }
}
