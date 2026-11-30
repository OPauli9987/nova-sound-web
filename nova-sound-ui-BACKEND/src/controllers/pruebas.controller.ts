import type { Request, Response } from 'express';
import { z } from 'zod';
import { PruebasService } from '../services/pruebas.service.js';
import { actorId, lineaTurnoSesion } from '../middlewares/auth.middleware.js';
import { responderError } from '../utils/errores.js';

const service = new PruebasService();

const evaluarPruebaSchema = z.object({
  // Operador, línea y turno salen de la sesión (RF-04 / D5)
  id_orden: z.number().int().positive('El ID de orden es obligatorio'),
  valida_encendido: z.boolean(),
  valida_audio: z.boolean(),
  valida_carga: z.boolean(),
  valida_bluetooth: z.boolean(),
  id_defecto: z.number().int().positive().optional(),
  descripcion_defecto: z.string().optional(),
  // CASO-02: si es re-prueba, la prueba reprobada que se repite
  id_prueba_origen: z.number().int().positive('La prueba de origen no es válida').optional(),
});

export class PruebasController {
  // F-04 / RF-09 / RF-10: Estación de prueba funcional (genera serie si pasa)
  static async evaluar(req: Request, res: Response) {
    try {
      const parsed = evaluarPruebaSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.issues[0].message });
      }

      const resultado = await service.evaluarPrueba({
        ...parsed.data,
        ...lineaTurnoSesion(req),
        id_operador: actorId(req),
      });
      const status = resultado.aprobado ? 201 : 200;
      res.status(status).json(resultado);
    } catch (err: any) {
      responderError(res, err);
    }
  }

  // CASO-02: reprobadas pendientes de re-prueba de una orden
  static async getPendientes(req: Request, res: Response) {
    try {
      const idOrden = Number(req.query.id_orden);
      if (!idOrden) return res.status(400).json({ error: 'Indique la orden (id_orden).' });
      res.json(await service.getReprobadasPendientes(idOrden));
    } catch (err: any) {
      responderError(res, err);
    }
  }

  static async getRecientes(req: Request, res: Response) {
    try {
      const limit = req.query.limit ? Number(req.query.limit) : 20;
      const data = await service.getRecientes(limit);
      res.json(data);
    } catch (err: any) {
      responderError(res, err);
    }
  }
}

