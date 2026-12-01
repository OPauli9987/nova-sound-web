import type { Request, Response } from 'express';
import { z } from 'zod';
import { EnsambleService } from '../services/ensamble.service.js';
import { actorId, lineaTurnoSesion, permisosDeRol } from '../middlewares/auth.middleware.js';
import { EnsambleRepository } from '../repositories/ensamble.repository.js';
import { esFechaValida } from '../utils/errores.js';
import { responderError } from '../utils/errores.js';

const service = new EnsambleService();

// Quien registra ensamble (Operador, Líder) solo ve la línea de su sesión; los roles de consulta
// (Subgerente, Gerente...) pueden pedir una línea con ?id_linea= o ver todas.
async function lineaVisible(req: Request): Promise<number | undefined> {
  const pedida = req.query.id_linea ? Number(req.query.id_linea) : undefined;
  const u = req.usuario;
  if (u?.id_linea) {
    const permisos = await permisosDeRol(u.id_rol);
    if (permisos.includes('ENSAMBLE_REGISTRAR')) return u.id_linea;
  }
  return pedida;
}

// RF-04 / D5: operador, línea y turno salen de la sesión; si el cuerpo los trae, se ignoran
const conteoSchema = z.object({
  id_orden: z.number().int().positive('El ID de orden es obligatorio'),
  cantidad: z.number().int().positive('La cantidad debe ser mayor a 0'),
});

// DOC-10: basta la orden; el backend liga el defecto al último conteo de esa orden
const defectoSchema = z.object({
  id_orden: z.number().int().positive('La orden no es válida').optional(),
  id_ensamble: z.number().int().positive('El ID del registro de ensamble no es válido (BD-06)').optional(),
  id_defecto: z.number().int().positive('El ID de defecto del catálogo es obligatorio (BD-06)'),
  etapa: z.string().optional(),
  cantidad: z.number().int().positive().optional().default(1),
  motivo: z.string().min(3, 'El motivo es obligatorio'),
});

export class EnsambleController {
  // F-03 / RF-04: Registrar piezas terminadas por conteo
  static async registrarConteo(req: Request, res: Response) {
    try {
      const parsed = conteoSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.issues[0].message });
      }

      const resultado = await service.registrarConteo({
        ...parsed.data,
        ...lineaTurnoSesion(req),
        id_operador: actorId(req),
      });
      res.status(201).json(resultado);
    } catch (err: any) {
      responderError(res, err);
    }
  }

  // DOC-03: reporte de ensamble en CSV compatible con Excel
  static async exportarCsv(req: Request, res: Response) {
    try {
      const q = req.query;
      const fecha = (v: unknown) => (typeof v === 'string' && esFechaValida(v) ? v : undefined);
      const filas = await new EnsambleRepository().exportar({
        fecha_desde: fecha(q.fecha_desde),
        fecha_hasta: fecha(q.fecha_hasta),
        id_linea: q.id_linea ? Number(q.id_linea) : undefined,
        id_turno: q.id_turno ? Number(q.id_turno) : undefined,
        id_orden: q.id_orden ? Number(q.id_orden) : undefined,
      });
      const celda = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
      const encabezado = ['Fecha', 'Turno', 'Linea', 'Orden', 'Modelo', 'Color', 'Operador', 'Cantidad', 'Piezas con defecto', 'Fecha y hora de registro'];
      const lineas = filas.map((f: any) =>
        [f.fecha, f.nombre_turno, f.nombre_linea, f.folio, f.nombre_modelo, f.nombre_color, f.operador, f.cantidad, f.piezas_con_defecto, f.fecha_registro ? new Date(f.fecha_registro).toISOString() : '']
          .map(celda)
          .join(',')
      );
      const csv = '\uFEFF' + [encabezado.join(','), ...lineas].join('\n');
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="reporte_ensamble.csv"');
      res.status(200).send(csv);
    } catch (err: any) {
      responderError(res, err);
    }
  }

  static async getRecientes(req: Request, res: Response) {
    try {
      const data = await service.getHistorialReciente(await lineaVisible(req), 100);
      res.json(data);
    } catch (err: any) {
      responderError(res, err);
    }
  }

  static async getDefectos(req: Request, res: Response) {
    try {
      const limit = req.query.limit ? Number(req.query.limit) : 50;
      const data = await service.getDefectosRecientes(await lineaVisible(req), limit);
      res.json(data);
    } catch (err: any) {
      responderError(res, err);
    }
  }

  static async registrarDefecto(req: Request, res: Response) {
    try {
      const parsed = defectoSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.issues[0].message });
      }

      const nuevo = await service.registrarDefecto({ ...parsed.data, id_usuario: actorId(req) });
      res.status(201).json({
        ok: true,
        mensaje: 'Defecto de ensamble registrado formalmente.',
        data: nuevo,
      });
    } catch (err: any) {
      responderError(res, err);
    }
  }
}

