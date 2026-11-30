import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';

// Sesión firmada que emite el login (RNF-01b / DOC-05). Dura un turno.
export const VIGENCIA_SESION = '8h';

export interface DatosSesion {
  id_usuario: number;
  id_linea: number | null;
  id_turno: number | null;
}

let secretoDesarrollo: string | null = null;

function secreto(): string {
  const configurado = process.env.JWT_SECRET;
  if (configurado && configurado.length >= 16) return configurado;
  if (process.env.NODE_ENV === 'production') {
    throw new Error('JWT_SECRET no está configurado (mínimo 16 caracteres). El servidor no puede emitir sesiones.');
  }
  if (!secretoDesarrollo) {
    secretoDesarrollo = crypto.randomBytes(32).toString('hex');
    console.warn('⚠ JWT_SECRET no definido: se usa un secreto temporal de desarrollo (las sesiones se pierden al reiniciar).');
  }
  return secretoDesarrollo;
}

/** Falla al arrancar si en producción no hay secreto configurado. */
export function validarConfiguracionSesion(): void {
  secreto();
}

export function firmarSesion(datos: DatosSesion): string {
  return jwt.sign(datos, secreto(), { expiresIn: VIGENCIA_SESION });
}

export function verificarSesion(token: string): DatosSesion | null {
  try {
    const p = jwt.verify(token, secreto()) as jwt.JwtPayload;
    if (!p || !Number(p.id_usuario)) return null;
    return {
      id_usuario: Number(p.id_usuario),
      id_linea: p.id_linea ? Number(p.id_linea) : null,
      id_turno: p.id_turno ? Number(p.id_turno) : null,
    };
  } catch {
    return null;
  }
}
