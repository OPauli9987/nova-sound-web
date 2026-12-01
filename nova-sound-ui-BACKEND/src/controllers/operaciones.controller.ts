import type { Request, Response } from 'express';
import { z } from 'zod';
import { CajasService } from '../services/cajas.service.js';
import { EmbarquesService } from '../services/embarques.service.js';
import { CierresTurnoService } from '../services/cierres-turno.service.js';
import { AutorizacionesService } from '../services/autorizaciones.service.js';
import { OrdenesRepository } from '../repositories/ordenes.repository.js';
import { ReportesRepository } from '../repositories/reportes.repository.js';
import {
  ParametrosRepository,
  BitacoraRepository,
  RespaldosRepository,
} from '../repositories/administracion.repository.js';
import { actorId, lineaTurnoSesion, permisosDeRol } from '../middlewares/auth.middleware.js';
import { responderError, traducirError, esFechaValida, hoyLocal } from '../utils/errores.js';
import { registrarAuditoria } from '../utils/auditoria.js';
import { invalidarMantenimiento, estadoMantenimiento as estadoMantenimientoActual } from '../middlewares/mantenimiento.middleware.js';
import { pool } from '../config/db.js';

// RN-09 / RN-11 / RN-14: quién pide y quién autoriza cada tipo de solicitud (caso §8)
const PERMISOS_SOLICITUD: Record<string, { solicitar: string; autorizar: string }> = {
  REAPERTURA_CAJA: { solicitar: 'EMPAQUE_SOLICITAR_REAPERTURA', autorizar: 'EMPAQUE_AUTORIZAR_REAPERTURA' },
  RETIRO_UNIDAD: { solicitar: 'EMPAQUE_SOLICITAR_REAPERTURA', autorizar: 'EMPAQUE_AUTORIZAR_REAPERTURA' },
  CORRECCION_CIERRE_TURNO: { solicitar: 'TURNO_CERRAR', autorizar: 'TURNO_AUTORIZAR_CORRECCION' },
};

async function exigirPermisoSolicitud(req: Request, tipo: string, accion: 'solicitar' | 'autorizar') {
  const reglas = PERMISOS_SOLICITUD[tipo];
  if (!reglas) {
    const err = new Error(`El tipo de solicitud "${tipo}" no es válido.`);
    (err as any).statusCode = 400;
    throw err;
  }
  const permisos = await permisosDeRol(req.usuario!.id_rol);
  if (!permisos.includes(reglas[accion])) {
    const err = new Error(
      accion === 'solicitar'
        ? 'Su rol no puede solicitar este tipo de autorización.'
        : 'Su rol no puede autorizar este tipo de solicitud.'
    );
    (err as any).statusCode = 403;
    throw err;
  }
}

const cajasService = new CajasService();
const embarquesService = new EmbarquesService();
const cierresService = new CierresTurnoService();
const autorizacionesService = new AutorizacionesService();
const ordenesRepo = new OrdenesRepository();
const reportesRepo = new ReportesRepository();
const paramRepo = new ParametrosRepository();
const bitacoraRepo = new BitacoraRepository();
const respaldosRepo = new RespaldosRepository();

// ==============================================================================
// 1. CONTROLADOR DE CAJAS Y EMPAQUE (RN-05 a RN-09, Incidente B)
// ==============================================================================
const createCajaSchema = z.object({
  id_cliente: z.number().int().positive('El ID de cliente es obligatorio'),
  id_modelo: z.number().int().positive('El ID de modelo es obligatorio'),
  id_color: z.number().int().positive().nullable().optional(),
  codigo_caja: z.string().optional(),
  id_usuario_creador: z.number().int().positive().optional(),
});

const empacarSerieSchema = z.object({
  id_caja: z.number().int().positive('El ID de caja es obligatorio'),
  numero_serie: z.string().min(3, 'El número de serie es obligatorio'),
  id_usuario: z.number().int().positive().optional(),
});

export class CajasController {
  static async getAll(_req: Request, res: Response) {
    try {
      const data = await cajasService.getAll();
      res.json(data);
    } catch (err: any) {
      responderError(res, err);
    }
  }

  static async getById(req: Request, res: Response) {
    try {
      const id = Number(req.params.id);
      const data = await cajasService.getById(id);
      res.json(data);
    } catch (err: any) {
      responderError(res, err);
    }
  }

  static async create(req: Request, res: Response) {
    try {
      const parsed = createCajaSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.issues[0].message });
      }

      const nueva = await cajasService.create({
        ...parsed.data,
        id_usuario_creador: actorId(req),
      });
      res.status(201).json({
        ok: true,
        mensaje: `Caja ${nueva.codigo_caja} abierta con éxito.`,
        data: nueva,
      });
    } catch (err: any) {
      responderError(res, err);
    }
  }

  static async empacarPorSerie(req: Request, res: Response) {
    try {
      const parsed = empacarSerieSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.issues[0].message });
      }

      const resultado = await cajasService.empacarUnidadPorSerie({
        ...parsed.data,
        id_usuario: actorId(req),
      });
      res.status(201).json(resultado);
    } catch (err: any) {
      responderError(res, err);
    }
  }

  static async cerrar(req: Request, res: Response) {
    try {
      const id = Number(req.params.id);
      const idUsuario = actorId(req);
      const updated = await cajasService.cerrar(id, idUsuario);
      res.json({
        ok: true,
        mensaje: `Caja ${updated.codigo_caja} cerrada formalmente.`,
        data: updated,
      });
    } catch (err: any) {
      responderError(res, err);
    }
  }

  static async retirarUnidad(req: Request, res: Response) {
    try {
      const idCaja = Number(req.params.id);
      const { id_unidad, id_usuario, motivo } = req.body;
      const resultado = await cajasService.retirarUnidad(
        idCaja,
        Number(id_unidad),
        actorId(req),
        motivo
      );
      res.json({
        ok: true,
        mensaje: 'Unidad retirada formalmente de la caja.',
        data: resultado,
      });
    } catch (err: any) {
      responderError(res, err);
    }
  }
}

// ==============================================================================
// 2. CONTROLADOR DE ÓRDENES DE PRODUCCIÓN (F-01, F-02, RF-01, RF-02)
// ==============================================================================
// DOC-01 / RNF-02: validaciones con mensajes en español; la fecha compromiso no puede ser pasada
const createOrdenSchema = z.object({
  folio: z.string({ error: 'El folio es obligatorio' }).trim().min(3, 'El folio es obligatorio (mínimo 3 caracteres)'),
  id_pedido: z.number({ error: 'El pedido debe ser un número' }).int().positive().optional(),
  id_cliente: z.number({ error: 'El cliente es obligatorio y debe ser un número' }).int().positive('El cliente es obligatorio'),
  id_modelo: z.number({ error: 'El modelo es obligatorio y debe ser un número' }).int().positive('El modelo es obligatorio'),
  id_color: z.number({ error: 'El color es obligatorio y debe ser un número' }).int().positive('El color es obligatorio'),
  cantidad: z
    .number({ error: 'La cantidad es obligatoria y debe ser un número' })
    .int('La cantidad debe ser un número entero')
    .positive('La cantidad debe ser mayor a 0')
    .max(10000, 'La cantidad máxima por orden es 10,000'),
  fecha_compromiso: z
    .string({ error: 'La fecha compromiso es obligatoria' })
    .refine(esFechaValida, 'La fecha compromiso debe ser una fecha válida con formato AAAA-MM-DD.')
    .refine((f) => f >= hoyLocal(), 'La fecha compromiso no puede ser anterior a hoy.'),
  id_usuario_registro: z.number().int().positive().optional(),
  id_linea_asignada: z.number().int().positive().nullable().optional(),
});

const updateOrdenSchema = z.object({
  folio: z.string().min(3, 'El folio es obligatorio').optional(),
  id_cliente: z.number().int().positive().optional(),
  id_modelo: z.number().int().positive().optional(),
  id_color: z.number().int().positive().optional(),
  cantidad: z
    .number()
    .int()
    .positive('La cantidad debe ser mayor a 0')
    .max(10000, 'La cantidad máxima por orden es 10,000')
    .optional(),
  fecha_compromiso: z.string().min(8, 'Fecha compromiso obligatoria').optional(),
  id_linea_asignada: z.number().int().positive().nullable().optional(),
  estado: z.enum(['Programada', 'Asignada', 'En Proceso', 'Pausada', 'Completada', 'Cancelada']).optional(),
  id_usuario: z.number().int().positive().optional(),
  // RN-12: toda edición o cancelación de una orden lleva motivo
  motivo: z.string({ error: 'Indique el motivo del cambio de la orden.' }).trim().min(5, 'El motivo del cambio debe tener al menos 5 caracteres.'),
});

export class OrdenesController {
  static async getAll(req: Request, res: Response) {
    try {
      const idLinea = req.query.id_linea ? Number(req.query.id_linea) : undefined;
      const data = await ordenesRepo.getAll(idLinea);
      res.json(data);
    } catch (err: any) {
      responderError(res, err);
    }
  }

  static async create(req: Request, res: Response) {
    try {
      const parsed = createOrdenSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.issues[0].message });
      }

      const nueva = await ordenesRepo.create({
        ...parsed.data,
        id_linea_asignada: parsed.data.id_linea_asignada ?? undefined,
        id_usuario_registro: actorId(req),
      });
      res.status(201).json({
        ok: true,
        mensaje: `Orden ${nueva.folio} creada exitosamente.`,
        data: nueva,
      });
    } catch (err: any) {
      responderError(res, err);
    }
  }

  // RF-01: Importación masiva (JSON o CSV). Cada fila se valida por separado; las buenas entran
  // y se devuelve un reporte con la fila y el motivo de las que no entraron. No se inventan valores.
  static async importar(req: Request, res: Response) {
    try {
      const idUsuario = actorId(req);
      const filas: Array<{ fila: number; datos: any }> = [];
      const rechazadas: Array<{ fila: number; folio: string | null; motivo: string }> = [];

      if (Array.isArray(req.body?.ordenes)) {
        req.body.ordenes.forEach((datos: any, i: number) => filas.push({ fila: i + 1, datos }));
      } else if (typeof req.body?.csv === 'string') {
        const lineas: string[] = req.body.csv.split(/\r?\n/);
        lineas.forEach((linea, i) => {
          const texto = linea.trim();
          if (!texto) return;
          const cols = texto.split(',').map((c) => c.trim());
          if (i === 0 && cols[0].toLowerCase().includes('folio')) return;
          if (cols.length < 6) {
            rechazadas.push({
              fila: i + 1,
              folio: cols[0] || null,
              motivo: 'Faltan columnas: se esperan folio, id_cliente, id_modelo, id_color, cantidad y fecha_compromiso.',
            });
            return;
          }
          const numero = (v: string) => (v === '' ? undefined : Number(v));
          filas.push({
            fila: i + 1,
            datos: {
              folio: cols[0],
              id_cliente: numero(cols[1]),
              id_modelo: numero(cols[2]),
              id_color: numero(cols[3]),
              cantidad: numero(cols[4]),
              fecha_compromiso: cols[5],
              id_linea_asignada: cols[6] ? Number(cols[6]) : undefined,
            },
          });
        });
      } else {
        return res.status(400).json({
          error: 'Debe enviar un arreglo "ordenes" o una cadena "csv" con las órdenes a importar (RF-01).',
        });
      }

      if (filas.length === 0 && rechazadas.length === 0) {
        return res.status(400).json({ error: 'No se encontraron órdenes para importar.' });
      }

      const importadas: any[] = [];
      for (const { fila, datos } of filas) {
        const parsed = createOrdenSchema.safeParse(datos);
        if (!parsed.success) {
          rechazadas.push({ fila, folio: datos?.folio ?? null, motivo: parsed.error.issues[0].message });
          continue;
        }
        try {
          importadas.push(
            await ordenesRepo.create({
              ...parsed.data,
              id_linea_asignada: parsed.data.id_linea_asignada ?? undefined,
              id_usuario_registro: idUsuario,
            })
          );
        } catch (e: any) {
          rechazadas.push({ fila, folio: parsed.data.folio, motivo: traducirError(e).mensaje });
        }
      }
      rechazadas.sort((a, b) => a.fila - b.fila);

      const total = importadas.length + rechazadas.length;
      res.status(importadas.length > 0 ? 201 : 400).json({
        ok: importadas.length > 0,
        mensaje: `Se importaron ${importadas.length} de ${total} órdenes.`,
        ...(importadas.length === 0 ? { error: 'Ninguna orden se pudo importar; revise el reporte por fila.' } : {}),
        total_importadas: importadas.length,
        importadas,
        rechazadas,
      });
    } catch (err: any) {
      responderError(res, err);
    }
  }

  static async asignarLinea(req: Request, res: Response) {
    try {
      const idOrden = Number(req.params.id);
      const { id_linea, id_usuario } = req.body;
      if (!id_linea) {
        return res.status(400).json({ error: 'Debe especificar el ID de línea a asignar.' });
      }

      const updated = await ordenesRepo.asignarLinea(
        idOrden,
        Number(id_linea),
        actorId(req),
        req.body.motivo
      );
      if (!updated) {
        return res.status(404).json({ error: `La orden ${idOrden} no fue encontrada.` });
      }

      res.json({
        ok: true,
        mensaje: `Orden ${updated.folio} asignada a la Línea ${id_linea} con éxito.`,
        data: updated,
      });
    } catch (err: any) {
      responderError(res, err);
    }
  }

  // DOC-02: línea de tiempo de la orden
  static async getHistorial(req: Request, res: Response) {
    try {
      res.json(await ordenesRepo.getHistorial(Number(req.params.id)));
    } catch (err: any) {
      responderError(res, err);
    }
  }

  static async update(req: Request, res: Response) {
    try {
      const idOrden = Number(req.params.id);
      if (isNaN(idOrden) || idOrden <= 0) {
        return res.status(400).json({ error: 'ID de orden no válido.' });
      }
      const parsed = updateOrdenSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.issues[0].message });
      }

      const updated = await ordenesRepo.update(idOrden, {
        ...parsed.data,
        id_usuario: actorId(req),
      });
      if (!updated) {
        return res.status(404).json({ error: `La orden ${idOrden} no fue encontrada.` });
      }

      res.json({
        ok: true,
        mensaje: `Orden ${updated.folio} actualizada con éxito.`,
        data: updated,
      });
    } catch (err: any) {
      responderError(res, err);
    }
  }
}

// ==============================================================================
// 3. CONTROLADOR DE EMBARQUES (F-10, F-11, Incidente C, RNF-03)
// ==============================================================================
// RF-22: solo estos datos del embarque son editables; pedido y cliente quedan fijos
const editarEmbarqueSchema = z
  .object({
    id_transportista: z.number().int().positive('Seleccione un transportista válido').optional(),
    fecha_programada: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'La fecha programada no es válida').optional(),
    observaciones: z.string().max(500, 'Las observaciones son demasiado largas').optional(),
  })
  .refine((d) => Object.keys(d).length > 0, { message: 'No hay cambios que guardar.' });

export class EmbarquesController {
  static async getAll(_req: Request, res: Response) {
    try {
      const data = await embarquesService.getAll();
      res.json(data);
    } catch (err: any) {
      responderError(res, err);
    }
  }

  static async create(req: Request, res: Response) {
    try {
      const nuevo = await embarquesService.create({
        ...req.body,
        id_usuario_creo: actorId(req),
      });
      res.status(201).json(nuevo);
    } catch (err: any) {
      responderError(res, err);
    }
  }

  static async actualizar(req: Request, res: Response) {
    try {
      const parsed = editarEmbarqueSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.issues[0].message });
      }
      const data = await embarquesService.actualizar(Number(req.params.id), parsed.data, actorId(req));
      res.json({ ok: true, mensaje: `Embarque ${data.referencia_embarque} actualizado.`, data });
    } catch (err: any) {
      responderError(res, err);
    }
  }

  static async cancelar(req: Request, res: Response) {
    try {
      const data = await embarquesService.cancelar(Number(req.params.id), actorId(req), String(req.body?.motivo ?? ''));
      res.json({ ok: true, mensaje: `Embarque ${data.referencia_embarque} cancelado; ${data.cajas_liberadas} caja(s) liberada(s).`, data });
    } catch (err: any) {
      responderError(res, err);
    }
  }

  static async despachar(req: Request, res: Response) {
    try {
      const id = Number(req.params.id);
      const idUsuario = actorId(req);
      const updated = await embarquesService.despachar(id, idUsuario);
      res.json({
        ok: true,
        mensaje: `Embarque ${updated.referencia_embarque} despachado exitosamente.`,
        data: updated,
      });
    } catch (err: any) {
      responderError(res, err);
    }
  }

  static async asignarCaja(req: Request, res: Response) {
    try {
      const { id_embarque, id_caja, id_usuario } = req.body;
      const asignado = await embarquesService.asignarCaja(
        Number(id_embarque),
        Number(id_caja),
        actorId(req)
      );
      res.status(201).json({
        ok: true,
        mensaje: 'Caja asignada y cargada en andén exitosamente.',
        data: asignado,
      });
    } catch (err: any) {
      responderError(res, err);
    }
  }

  static async retirarCaja(req: Request, res: Response) {
    try {
      const { id_embarque, id_caja, id_usuario, motivo } = req.body;
      const retirado = await embarquesService.retirarCaja(
        Number(id_embarque),
        Number(id_caja),
        actorId(req),
        motivo
      );
      res.json({
        ok: true,
        mensaje: 'Caja retirada del embarque formalmente.',
        data: retirado,
      });
    } catch (err: any) {
      responderError(res, err);
    }
  }

  static async getHistorial(req: Request, res: Response) {
    try {
      const id = Number(req.params.id);
      const historial = await embarquesService.getHistorial(id);
      res.json(historial);
    } catch (err: any) {
      responderError(res, err);
    }
  }
}

// ==============================================================================
// 4. CONTROLADOR DE CIERRES DE TURNO (F-12, RF-07, RF-08, RF-29, INC-A, INC-D)
// ==============================================================================
export class TurnosController {
  static async getMetricas(req: Request, res: Response) {
    try {
      const fecha = (req.query.fecha as string) || new Date().toISOString().split('T')[0];
      const idTurno = Number(req.query.id_turno) || 1;
      const idLinea = Number(req.query.id_linea) || 1;
      const idOrden = req.query.id_orden ? Number(req.query.id_orden) : undefined;
      const metricas = await cierresService.calcularMetricas(fecha, idTurno, idLinea, idOrden);
      res.json(metricas);
    } catch (err: any) {
      responderError(res, err);
    }
  }

  static async consolidarCierre(req: Request, res: Response) {
    try {
      // D5: el cierre es del turno y la línea de la sesión del líder; el cuerpo no los decide
      const { fecha, observaciones } = req.body;
      const { id_linea, id_turno } = lineaTurnoSesion(req);
      const resultado = await cierresService.consolidarCierre({
        fecha: fecha || new Date().toISOString().split('T')[0],
        id_turno,
        id_linea,
        id_lider: actorId(req),
        observaciones,
      });
      res.status(201).json(resultado);
    } catch (err: any) {
      responderError(res, err);
    }
  }

  static async corregirCierre(req: Request, res: Response) {
    try {
      const idCierre = Number(req.params.id);
      const { id_autorizacion, id_usuario, observaciones } = req.body;
      const resultado = await cierresService.corregirCierreConAutorizacion(idCierre, {
        id_autorizacion: Number(id_autorizacion),
        id_usuario: actorId(req),
        observaciones,
      });
      res.json(resultado);
    } catch (err: any) {
      responderError(res, err);
    }
  }

  static async exportarCsv(req: Request, res: Response) {
    try {
      const idCierre = req.params.id ? Number(req.params.id) : undefined;
      const { filename, csv } = await cierresService.exportarCsv(idCierre);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.status(200).send(csv);
    } catch (err: any) {
      responderError(res, err);
    }
  }

  static async getAllCierres(req: Request, res: Response) {
    try {
      const limit = req.query.limit ? Number(req.query.limit) : 20;
      const cierres = await cierresService.getAll(limit);
      res.json(cierres);
    } catch (err: any) {
      responderError(res, err);
    }
  }
}

// ==============================================================================
// 5. CONTROLADOR DE GOBERNANZA Y AUTORIZACIONES (BD-13, RN-09, RN-11)
// ==============================================================================
export class AutorizacionesController {
  static async getAll(req: Request, res: Response) {
    try {
      const estado = req.query.estado as string | undefined;
      const data = await autorizacionesService.getAll(estado);
      res.json(data);
    } catch (err: any) {
      responderError(res, err);
    }
  }

  static async solicitar(req: Request, res: Response) {
    try {
      const { tipo, id_referencia, motivo, valores_corregidos } = req.body;
      const tipoNormalizado = tipo === 'AJUSTE_CIERRE' ? 'CORRECCION_CIERRE_TURNO' : tipo;
      await exigirPermisoSolicitud(req, tipoNormalizado, 'solicitar');
      const resultado = await autorizacionesService.solicitar({
        tipo: tipoNormalizado,
        id_referencia: Number(id_referencia),
        id_usuario_solicita: actorId(req),
        motivo,
        valores_corregidos,
      });
      res.status(201).json(resultado);
    } catch (err: any) {
      responderError(res, err);
    }
  }

  static async resolver(req: Request, res: Response) {
    try {
      const id = Number(req.params.id);
      const { estado, comentario_resolucion } = req.body;
      const solicitud = await autorizacionesService.obtener(id);
      if (!solicitud) {
        return res.status(404).json({ error: `La solicitud con ID ${id} no existe.` });
      }
      await exigirPermisoSolicitud(req, solicitud.tipo, 'autorizar');
      const resultado = await autorizacionesService.resolver(id, {
        estado,
        id_usuario_autoriza: actorId(req),
        comentario_resolucion: comentario_resolucion || 'Resolución de supervisión',
      });
      res.json(resultado);
    } catch (err: any) {
      responderError(res, err);
    }
  }
}

// ==============================================================================
// 6. CONTROLADOR DE ADMINISTRACIÓN, PARÁMETROS Y AUDITORÍA
// ==============================================================================
export class AdministracionController {
  static async getParametros(_req: Request, res: Response) {
    try {
      const data = await paramRepo.getAll();
      res.json(data);
    } catch (err: any) {
      responderError(res, err);
    }
  }

  // RF-32: el valor debe corresponder al tipo del parámetro; el cambio queda en bitácora (RN-12)
  static async updateParametro(req: Request, res: Response) {
    try {
      const id = Number(req.params.id);
      const valor = String(req.body.valor ?? '').trim();
      const actual = (await paramRepo.getAll()).find((x: any) => Number(x.id) === id);
      if (!actual) return res.status(404).json({ error: `El parámetro ${id} no existe.` });
      if (valor === '') return res.status(400).json({ error: 'El valor del parámetro es obligatorio.' });
      if (actual.tipo_dato === 'INT' && !/^-?\d+$/.test(valor)) {
        return res.status(400).json({ error: `El parámetro ${actual.clave} debe ser un número entero.` });
      }
      if (actual.tipo_dato === 'BOOLEAN' && !['true', 'false'].includes(valor)) {
        return res.status(400).json({ error: `El parámetro ${actual.clave} debe ser true o false.` });
      }
      const updated = await paramRepo.update(id, valor);
      invalidarMantenimiento();
      await registrarAuditoria(pool, {
        id_usuario: actorId(req),
        modulo: 'Sistema',
        accion: `Cambio de parámetro ${actual.clave}`,
        entidad: 'parametros_sistema',
        id_registro: id,
        antes: String(actual.valor),
        despues: valor,
        motivo: typeof req.body.motivo === 'string' && req.body.motivo.trim() ? req.body.motivo.trim() : 'Gestión del sistema (RF-32)',
      });
      res.json(updated);
    } catch (err: any) {
      responderError(res, err);
    }
  }

  // RF-30: bitácora con filtros (fechas, usuario, módulo, entidad, texto) y paginación
  static async getBitacora(req: Request, res: Response) {
    try {
      const q = req.query;
      const fecha = (v: unknown) => (typeof v === 'string' && esFechaValida(v) ? v : undefined);
      const pagina = Math.max(1, Number(q.pagina) || 1);
      const porPagina = Math.min(200, Math.max(1, Number(q.por_pagina) || 50));
      const data = await bitacoraRepo.buscar({
        fecha_desde: fecha(q.fecha_desde),
        fecha_hasta: fecha(q.fecha_hasta),
        id_usuario: q.id_usuario ? Number(q.id_usuario) : undefined,
        modulo: typeof q.modulo === 'string' && q.modulo ? q.modulo : undefined,
        entidad: typeof q.entidad === 'string' && q.entidad ? q.entidad : undefined,
        texto: typeof q.texto === 'string' && q.texto.trim() ? q.texto.trim() : undefined,
        pagina,
        por_pagina: porPagina,
      });
      res.json(data);
    } catch (err: any) {
      responderError(res, err);
    }
  }

  // Monitoreo de Sistema: estado de BD, usuarios, actividad de hoy, último respaldo y mantenimiento
  static async getResumen(_req: Request, res: Response) {
    try {
      const r = await pool.query(
        `SELECT
           (SELECT COUNT(*) FROM usuarios WHERE activo)::int AS usuarios_activos,
           (SELECT COUNT(*) FROM usuarios WHERE NOT activo)::int AS usuarios_inactivos,
           (SELECT COUNT(*) FROM bitacora WHERE DATE(fecha_hora) = CURRENT_DATE)::int AS movimientos_bitacora_hoy,
           (SELECT COUNT(*) FROM solicitudes_autorizacion WHERE estado = 'PENDIENTE')::int AS autorizaciones_pendientes`
      );
      const respaldo = await pool.query(
        `SELECT r.fecha_hora, r.exitoso, r.archivo_respaldo, u.usuario_login
         FROM respaldos_log r LEFT JOIN usuarios u ON u.id = r.id_usuario
         ORDER BY r.id DESC LIMIT 1`
      );
      const mant = await estadoMantenimientoActual();
      res.json({
        base_datos: 'OK',
        ...r.rows[0],
        ultimo_respaldo: respaldo.rows[0] ?? null,
        modo_mantenimiento: mant.activo,
        mensaje_mantenimiento: mant.mensaje,
        servidor_activo_desde: new Date(Date.now() - process.uptime() * 1000).toISOString(),
      });
    } catch (err: any) {
      responderError(res, err);
    }
  }

  static async getRespaldos(_req: Request, res: Response) {
    try {
      const data = await respaldosRepo.getAll();
      res.json(data);
    } catch (err: any) {
      responderError(res, err);
    }
  }

  // DOC-07 / D6: el respaldo exporta las tablas de trazabilidad como archivo descargable y registra
  // el resultado real (el cliente ya no decide si fue exitoso). No se guarda en el servidor.
  static async createRespaldo(req: Request, res: Response) {
    const idUsuario = actorId(req);
    const sello = new Date().toISOString().replace(/[-:]/g, '').replace('T', '_').substring(0, 15);
    const archivo = `respaldo_trazabilidad_${sello}.json`;
    try {
      const tablas = await respaldosRepo.exportarTablas();
      const contenido = JSON.stringify({ archivo, generado_en: new Date().toISOString(), generado_por: idUsuario, tablas });
      await respaldosRepo.insert(idUsuario, true, archivo);
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${archivo}"`);
      res.status(200).send(contenido);
    } catch (err: any) {
      await respaldosRepo.insert(idUsuario, false, archivo).catch(() => undefined);
      responderError(res, err);
    }
  }
}

// ==============================================================================
// 7. CONTROLADOR DE OBJETIVOS Y REPORTES GERENCIALES (RF-05, RF-15, RF-24..29)
// ==============================================================================
// RF-26..28: filtros comunes de los reportes (las fechas inválidas se ignoran)
const filtrosReporte = (req: Request) => {
  const fecha = (v: unknown) => (typeof v === 'string' && esFechaValida(v) ? v : undefined);
  const num = (v: unknown) => (v ? Number(v) : undefined);
  return {
    id_linea: num(req.query.id_linea),
    id_turno: num(req.query.id_turno),
    id_modelo: num(req.query.id_modelo),
    id_orden: num(req.query.id_orden),
    fecha_desde: fecha(req.query.fecha_desde),
    fecha_hasta: fecha(req.query.fecha_hasta),
  };
};

// RF-05: objetivo de producción válido
const objetivoSchema = z.object({
  fecha: z.string().refine(esFechaValida, 'La fecha del objetivo debe tener formato AAAA-MM-DD.'),
  id_turno: z.number({ error: 'El turno es obligatorio' }).int().positive('El turno es obligatorio'),
  id_linea: z.number({ error: 'La línea es obligatoria' }).int().positive('La línea es obligatoria'),
  id_modelo: z.number({ error: 'El modelo es obligatorio' }).int().positive('El modelo es obligatorio'),
  cantidad_objetivo: z.number({ error: 'La cantidad objetivo es obligatoria' }).int().positive('La cantidad objetivo debe ser mayor a 0'),
});

export class ReportesController {
  static async getObjetivos(req: Request, res: Response) {
    try {
      const data = await reportesRepo.getObjetivos({
        fecha: req.query.fecha as string | undefined,
        id_turno: req.query.id_turno ? Number(req.query.id_turno) : undefined,
        id_linea: req.query.id_linea ? Number(req.query.id_linea) : undefined,
        id_modelo: req.query.id_modelo ? Number(req.query.id_modelo) : undefined,
      });
      res.json(data);
    } catch (err: any) {
      responderError(res, err);
    }
  }

  static async upsertObjetivo(req: Request, res: Response) {
    try {
      const parsed = objetivoSchema.safeParse({ fecha: new Date().toISOString().split('T')[0], ...req.body });
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.issues[0].message });
      }
      // RNF-04: alta o cambio del objetivo con antes y después
      const anterior = (await reportesRepo.getObjetivos(parsed.data)).find(
        (o: any) => Number(o.id_turno) === parsed.data.id_turno && Number(o.id_linea) === parsed.data.id_linea && Number(o.id_modelo) === parsed.data.id_modelo
      );
      const obj = await reportesRepo.upsertObjetivo(parsed.data);
      await registrarAuditoria(pool, {
        id_usuario: actorId(req),
        modulo: 'Órdenes',
        accion: anterior ? 'Cambio de objetivo de producción' : 'Alta de objetivo de producción',
        entidad: 'objetivos',
        id_registro: obj.id,
        antes: anterior ? { cantidad_objetivo: Number(anterior.cantidad_objetivo) } : null,
        despues: { ...parsed.data },
        motivo: typeof req.body.motivo === 'string' && req.body.motivo.trim() ? req.body.motivo.trim() : 'Definición de objetivos (RF-05)',
      });
      res.status(201).json({
        ok: true,
        mensaje: 'Objetivo de producción registrado formalmente.',
        data: obj,
      });
    } catch (err: any) {
      responderError(res, err);
    }
  }

  // RF-05: editar la cantidad de un objetivo (RNF-04: queda en bitácora con antes y después)
  static async actualizarObjetivo(req: Request, res: Response) {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'El objetivo indicado no es válido.' });
      const parsed = z
        .object({ cantidad_objetivo: z.number({ error: 'La cantidad objetivo es obligatoria' }).int().positive('La cantidad objetivo debe ser mayor a 0') })
        .safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });

      const anterior = await reportesRepo.getObjetivoById(id);
      if (!anterior) return res.status(404).json({ error: 'El objetivo indicado no existe.' });
      const obj = await reportesRepo.actualizarCantidadObjetivo(id, parsed.data.cantidad_objetivo);
      await registrarAuditoria(pool, {
        id_usuario: actorId(req),
        modulo: 'Órdenes',
        accion: 'Cambio de objetivo de producción',
        entidad: 'objetivos',
        id_registro: id,
        antes: { cantidad_objetivo: Number(anterior.cantidad_objetivo) },
        despues: { cantidad_objetivo: parsed.data.cantidad_objetivo },
        motivo: typeof req.body.motivo === 'string' && req.body.motivo.trim() ? req.body.motivo.trim() : 'Corrección de objetivo (RF-05)',
      });
      res.json({ ok: true, mensaje: 'Objetivo de producción actualizado.', data: obj });
    } catch (err: any) {
      responderError(res, err);
    }
  }

  static async eliminarObjetivo(req: Request, res: Response) {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'El objetivo indicado no es válido.' });
      const anterior = await reportesRepo.getObjetivoById(id);
      if (!anterior) return res.status(404).json({ error: 'El objetivo indicado no existe.' });
      await reportesRepo.eliminarObjetivo(id);
      await registrarAuditoria(pool, {
        id_usuario: actorId(req),
        modulo: 'Órdenes',
        accion: 'Baja de objetivo de producción',
        entidad: 'objetivos',
        id_registro: id,
        antes: {
          fecha: String(anterior.fecha).substring(0, 10),
          id_turno: Number(anterior.id_turno),
          id_linea: Number(anterior.id_linea),
          id_modelo: Number(anterior.id_modelo),
          cantidad_objetivo: Number(anterior.cantidad_objetivo),
        },
        motivo: typeof req.query.motivo === 'string' && req.query.motivo.trim() ? req.query.motivo.trim() : 'Objetivo eliminado (RF-05)',
      });
      res.json({ ok: true, mensaje: 'Objetivo de producción eliminado.' });
    } catch (err: any) {
      responderError(res, err);
    }
  }

  static async getDistribucionCalidad(req: Request, res: Response) {
    try {
      const agrupar = String(req.query.agrupar_por || '');
      const data = await reportesRepo.getDistribucionCalidad({
        ...filtrosReporte(req),
        agrupar_por: ['modelo', 'linea', 'turno'].includes(agrupar) ? (agrupar as 'modelo' | 'linea' | 'turno') : undefined,
      });
      res.json(data);
    } catch (err: any) {
      responderError(res, err);
    }
  }

  static async getParetoDefectos(req: Request, res: Response) {
    try {
      const data = await reportesRepo.getParetoDefectos({
        ...filtrosReporte(req),
        id_estado_resultado: req.query.id_estado_resultado ? Number(req.query.id_estado_resultado) : undefined,
      });
      res.json(data);
    } catch (err: any) {
      responderError(res, err);
    }
  }

  // RF-26 / RF-06: producción real contra objetivo
  static async getProduccionVsObjetivo(req: Request, res: Response) {
    try {
      res.json(await reportesRepo.getProduccionVsObjetivo(filtrosReporte(req)));
    } catch (err: any) {
      responderError(res, err);
    }
  }

  static async getCajasPorCliente(_req: Request, res: Response) {
    try {
      const data = await reportesRepo.getCajasPorCliente();
      res.json(data);
    } catch (err: any) {
      responderError(res, err);
    }
  }

  // RF-29: Exportar reporte de Pareto de defectos / calidad en CSV
  static async exportarReporteCsv(req: Request, res: Response) {
    try {
      const pareto = await reportesRepo.getParetoDefectos(filtrosReporte(req));
      const headers = ['ID Defecto', 'Categoria', 'Descripcion', 'Severidad', 'Total Incidencias', 'Porcentaje'];
      const rows = pareto.map((r) =>
        [
          r.id_defecto,
          r.categoria,
          `"${String(r.descripcion).replace(/"/g, '""')}"`,
          r.severidad,
          r.total_incidencias,
          `${r.porcentaje}%`,
        ].join(',')
      );
      const csv = '\uFEFF' + [headers.join(','), ...rows].join('\n');
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="reporte_pareto_defectos.csv"');
      res.status(200).send(csv);
    } catch (err: any) {
      responderError(res, err);
    }
  }
}