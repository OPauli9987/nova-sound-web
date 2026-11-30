import type { Request, Response, NextFunction } from 'express';
import { pool } from '../config/db.js';
import { permisosDeRol } from './auth.middleware.js';

// RNF-07: mientras el modo mantenimiento esté activo se rechazan las capturas (todo lo que no sea consulta).
// El Administrador puede seguir operando para apagarlo. El estado se guarda 15 s en memoria.
const VIGENCIA_MS = 15_000;
let cache: { activo: boolean; mensaje: string; hasta: number } | null = null;

export function invalidarMantenimiento() {
  cache = null;
}

export async function estadoMantenimiento() {
  if (cache && Date.now() < cache.hasta) return cache;
  const res = await pool.query(
    "SELECT clave, valor FROM parametros_sistema WHERE clave IN ('SISTEMA_MODO_MANTENIMIENTO', 'MENSAJE_MANTENIMIENTO')"
  );
  const valores: Record<string, string> = {};
  for (const r of res.rows) valores[r.clave] = r.valor;
  cache = {
    activo: valores.SISTEMA_MODO_MANTENIMIENTO === 'true',
    mensaje: valores.MENSAJE_MANTENIMIENTO || 'Sistema en mantenimiento',
    hasta: Date.now() + VIGENCIA_MS,
  };
  return cache;
}

export async function bloquearEnMantenimiento(req: Request, res: Response, next: NextFunction) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  try {
    const estado = await estadoMantenimiento();
    if (!estado.activo) return next();
    const permisos = await permisosDeRol(req.usuario!.id_rol);
    if (permisos.includes('SISTEMAS_ADMIN')) return next();
    return res.status(503).json({
      error: `Sistema en mantenimiento: ${estado.mensaje}. Las capturas están deshabilitadas por el momento.`,
      modo_mantenimiento: true,
    });
  } catch {
    // Si no se puede leer el parámetro, no se detiene la operación de la planta
    return next();
  }
}
