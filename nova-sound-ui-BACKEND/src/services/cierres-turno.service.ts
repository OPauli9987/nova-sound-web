import { CierresTurnoRepository } from '../repositories/cierres-turno.repository.js';
import { pool } from '../config/db.js';
import { RolesEnum } from '../types/index.js';
import { errorConEstado } from '../utils/errores.js';
import { registrarAuditoria } from '../utils/auditoria.js';

// RF-08: valores del cierre que el líder puede corregir
export const CAMPOS_CORREGIBLES = [
  'piezas_ensambladas',
  'piezas_probadas',
  'piezas_liberadas',
  'piezas_empacadas',
  'piezas_embarcadas',
  'piezas_scrap',
] as const;

const fechaTexto = (f: any) => (typeof f === 'string' ? f.split('T')[0] : new Date(f).toISOString().split('T')[0]);

export class CierresTurnoService {
  constructor(private repo = new CierresTurnoRepository(), private dbPool: any = pool) {}

  // INC-A / INC-D / RF-07 / RF-33: Cálculo de métricas por turno, línea y orden (opcional)
  // RF-06: además de las etapas, el objetivo real del turno y el cumplimiento (liberadas ÷ objetivo)
  async calcularMetricas(fecha: string, idTurno: number, idLinea: number, idOrden?: number) {
    if (idOrden !== undefined) {
      return this.repo.getMetricasBalance(fecha, idTurno, idLinea, idOrden);
    }
    const metricas = await this.repo.getMetricasBalance(fecha, idTurno, idLinea);
    const objetivo = await this.repo.getObjetivoTurno(fecha, idTurno, idLinea);
    return {
      ...metricas,
      objetivo,
      cumplimiento_pct: objetivo ? Number(((metricas.piezas_liberadas / objetivo) * 100).toFixed(1)) : null,
    };
  }

  async consolidarCierre(data: {
    fecha: string;
    id_turno: number;
    id_linea: number;
    id_lider: number;
    observaciones?: string;
  }) {
    // RN-11: Verificar que un Operador (id_rol = 1) no pueda generar ni modificar un cierre de turno
    try {
      const userRes = await this.dbPool.query('SELECT id_rol, nombre_completo FROM usuarios WHERE id = $1', [data.id_lider]);
      if (userRes.rows.length > 0 && Number(userRes.rows[0].id_rol) === RolesEnum.OPERADOR) {
        const err = new Error('Violación de Gobernanza (RN-11): Un Operador no puede generar ni modificar cierres de turno.');
        (err as any).statusCode = 403;
        throw err;
      }
    } catch (e: any) {
      if (e.statusCode === 403) throw e;
    }

    // INC-D: un turno de una línea se cierra una sola vez; para cambiarlo se pide corrección
    const folioExistente = await this.repo.existeCierre(data.fecha, data.id_turno, data.id_linea);
    if (folioExistente) {
      throw errorConEstado(
        `Este turno ya tiene el cierre ${folioExistente}. Para cambiar sus cifras solicite una corrección.`,
        409
      );
    }

    // 1. Calcular métricas reales de balance de masa
    const metricas = await this.repo.getMetricasBalance(data.fecha, data.id_turno, data.id_linea);

    // 2. Crear el cierre formal
    const cierre = await this.repo.create({
      fecha: data.fecha,
      id_turno: data.id_turno,
      id_linea: data.id_linea,
      id_lider: data.id_lider,
      metricas,
      observaciones: data.observaciones,
    });

    // 3. Registrar en bitácora unificada (RN-12 / BD-15)
    await registrarAuditoria(this.dbPool, {
      id_usuario: data.id_lider,
      modulo: 'Turnos',
      accion: 'Cierre formal de turno consolidado',
      entidad: 'cierres_turno',
      id_registro: cierre.id,
      despues: JSON.stringify(metricas),
      motivo: data.observaciones || 'Consolidación de fin de turno',
    });

    return {
      ok: true,
      mensaje: `Cierre de turno ${cierre.folio_cierre} registrado formalmente.`,
      cierre,
    };
  }

  // RF-08 / RN-11 / RN-12: Aplicar corrección a un cierre de turno con autorización aprobada de Subgerente/Gerente
  async corregirCierreConAutorizacion(
    idCierre: number,
    data: {
      id_autorizacion: number;
      id_usuario: number;
      observaciones?: string;
    }
  ) {
    const cierreActual = await this.repo.getById(idCierre);
    if (!cierreActual) {
      const err = new Error(`El cierre de turno con ID ${idCierre} no existe.`);
      (err as any).statusCode = 404;
      throw err;
    }

    const solRes = await this.dbPool.query(
      `SELECT * FROM solicitudes_autorizacion WHERE id = $1 AND tipo = 'CORRECCION_CIERRE_TURNO' AND id_referencia = $2;`,
      [data.id_autorizacion, idCierre]
    );
    const solicitud = solRes.rows[0];
    if (!solicitud || solicitud.estado !== 'APROBADA') {
      const err = new Error(
        'Violación de Gobernanza (RN-11 / RF-08): No se puede modificar un cierre de turno sin una solicitud de autorización APROBADA por Subgerente o Gerente de Producción.'
      );
      (err as any).statusCode = 403;
      throw err;
    }

    // RF-08: si la solicitud trae valores capturados, ya se aplicaron al aprobarla
    if (solicitud.datos_propuestos) {
      return {
        ok: true,
        mensaje: `La corrección del cierre ${cierreActual.folio_cierre} ya se aplicó al aprobar la solicitud ${solicitud.folio_solicitud}.`,
        cierre: cierreActual,
      };
    }

    const fechaStr =
      typeof cierreActual.fecha === 'string'
        ? cierreActual.fecha.split('T')[0]
        : new Date(cierreActual.fecha).toISOString().split('T')[0];

    const nuevasMetricas = await this.repo.getMetricasBalance(
      fechaStr,
      cierreActual.id_turno,
      cierreActual.id_linea
    );

    const actualizado = await this.repo.actualizarConMetricas(
      idCierre,
      nuevasMetricas,
      'Corregido',
      data.observaciones || `Corregido bajo autorización ${solicitud.folio_solicitud}`
    );

    await registrarAuditoria(this.dbPool, {
      id_usuario: data.id_usuario,
      modulo: 'Turnos',
      accion: `Corrección autorizada de cierre ${cierreActual.folio_cierre}`,
      entidad: 'cierres_turno',
      id_registro: idCierre,
      antes: JSON.stringify({
          piezas_ensambladas: cierreActual.piezas_ensambladas,
          piezas_probadas: cierreActual.piezas_probadas,
          piezas_liberadas: cierreActual.piezas_liberadas,
          piezas_empacadas: cierreActual.piezas_empacadas,
          piezas_embarcadas: cierreActual.piezas_embarcadas,
          piezas_scrap: cierreActual.piezas_scrap,
          diferencia_balance: cierreActual.diferencia_balance,
          estado: cierreActual.estado,
        }),
      despues: JSON.stringify(nuevasMetricas),
      motivo: data.observaciones || solicitud.motivo,
      id_autorizacion: solicitud.id,
    });

    return {
      ok: true,
      mensaje: `Cierre de turno ${cierreActual.folio_cierre} recalculado y actualizado con estado Corregido.`,
      cierre: actualizado,
    };
  }

  // RF-29 / INC-D: Exportar cierre(s) de turno en formato CSV compatible con Excel
  async exportarCsv(idCierre?: number): Promise<{ filename: string; csv: string }> {
    const cierres = idCierre
      ? [await this.repo.getById(idCierre)].filter(Boolean) as any[]
      : await this.repo.getAll(100);

    if (idCierre && cierres.length === 0) {
      throw errorConEstado(`El cierre de turno con ID ${idCierre} no existe.`, 404);
    }

    const headers = [
      'Folio Cierre',
      'Fecha',
      'Linea',
      'Turno',
      'Lider de Linea',
      'Piezas Ensambladas',
      'Piezas Probadas',
      'Piezas Liberadas (Calidad)',
      'Piezas Empacadas',
      'Piezas Embarcadas',
      'Piezas Scrap',
      'Diferencia Balance',
      // INC-A: dónde quedó la diferencia
      'Reprobadas sin Re-prueba',
      'En Retrabajo',
      'En Retencion',
      'Pendientes de Calidad',
      'Liberadas sin Empacar',
      'Empacadas sin Embarcar',
      // RF-29: objetivo real del turno y cumplimiento = liberadas ÷ objetivo
      'Objetivo',
      'Cumplimiento %',
      'Estado',
      'Fecha Hora Cierre',
      'Observaciones',
    ];

    const rows = await Promise.all(
      cierres.map(async (c) => {
        const fechaStr = fechaTexto(c.fecha);
        const objetivo = await this.repo.getObjetivoTurno(fechaStr, c.id_turno, c.id_linea);
        const cumplimiento = objetivo ? ((Number(c.piezas_liberadas) / objetivo) * 100).toFixed(1) : '';
        return [
          c.folio_cierre,
          fechaStr,
          c.nombre_linea || `L${c.id_linea}`,
          c.nombre_turno || `T${c.id_turno}`,
          `"${String(c.nombre_lider || c.id_lider).replace(/"/g, '""')}"`,
          c.piezas_ensambladas,
          c.piezas_probadas,
          c.piezas_liberadas,
          c.piezas_empacadas,
          c.piezas_embarcadas,
          c.piezas_scrap,
          c.diferencia_balance,
          c.piezas_reprobadas_pendientes ?? 0,
          c.piezas_retrabajo ?? 0,
          c.piezas_retencion ?? 0,
          c.piezas_pendientes_calidad ?? 0,
          c.piezas_liberadas_sin_empacar ?? 0,
          c.piezas_empacadas_sin_embarcar ?? 0,
          objetivo ?? '',
          cumplimiento,
          c.estado,
          c.fecha_hora_cierre ? new Date(c.fecha_hora_cierre).toISOString() : '',
          `"${String(c.observaciones || '').replace(/"/g, '""')}"`,
        ].join(',');
      })
    );

    const csvContent = '\uFEFF' + [headers.join(','), ...rows].join('\n');
    const filename = idCierre && cierres[0] ? `cierre_${cierres[0].folio_cierre}.csv` : 'cierres_turno_nova_sound.csv';
    return { filename, csv: csvContent };
  }

  async getAll(limit = 20) {
    return this.repo.getAll(limit);
  }
}
