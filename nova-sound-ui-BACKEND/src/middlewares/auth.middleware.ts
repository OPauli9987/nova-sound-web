import type { Request, Response, NextFunction } from 'express';
import { pool } from '../config/db.js';
import { RolesEnum } from '../types/index.js';
import { verificarSesion } from '../config/auth.js';

// Matriz canónica de los 9 roles oficiales del Caso Nova Sound (P-37 / BD-14 / RN-14)
export const MATRIZ_PERMISOS_ROLES: Record<number, string[]> = {
  [RolesEnum.OPERADOR]: ['ENSAMBLE_REGISTRAR', 'PRUEBA_EVALUAR'],
  [RolesEnum.LIDER_LINEA]: ['ENSAMBLE_REGISTRAR', 'PRUEBA_EVALUAR', 'TURNO_CERRAR', 'REPORTES_CONSULTAR'],
  [RolesEnum.INSPECTOR_CALIDAD]: ['CALIDAD_DICTAMINAR', 'REPORTES_CONSULTAR'], // D4: solo dictamina
  [RolesEnum.ALMACEN_EMPAQUE]: ['EMPAQUE_OPERAR', 'EMPAQUE_SOLICITAR_REAPERTURA', 'EMBARQUE_OPERAR'],
  [RolesEnum.SUPERVISOR_ALMACEN]: [
    'EMPAQUE_OPERAR',
    'EMPAQUE_SOLICITAR_REAPERTURA',
    'EMPAQUE_AUTORIZAR_REAPERTURA',
    'EMBARQUE_OPERAR',
    'REPORTES_CONSULTAR',
  ],
  // D3: el Subgerente no consolida cierres; solo autoriza correcciones
  [RolesEnum.SUBGERENTE_PRODUCCION]: ['ORDENES_GESTIONAR', 'TURNO_AUTORIZAR_CORRECCION', 'REPORTES_CONSULTAR'],
  [RolesEnum.GERENTE_PRODUCCION]: ['ORDENES_GESTIONAR', 'TURNO_AUTORIZAR_CORRECCION', 'REPORTES_CONSULTAR'],
  [RolesEnum.GERENTE_PLANTA]: ['REPORTES_CONSULTAR'],
  [RolesEnum.ADMINISTRADOR_SISTEMA]: ['SISTEMAS_ADMIN', 'REPORTES_CONSULTAR'],
};

// RNF-01b / DOC-05 / RNF-01a: la identidad sale solo del token firmado en el login.
// Se recarga el usuario de la BD en cada petición para tomar su rol real y respetar una baja inmediata.
export async function requireAuth(req: Request, res: Response, next: NextFunction) {
  const cabecera = req.headers.authorization;
  const token = cabecera?.startsWith('Bearer ') ? cabecera.slice(7).trim() : '';
  if (!token) {
    return res.status(401).json({ error: 'Sesión requerida. Inicia sesión para continuar.' });
  }
  const sesion = verificarSesion(token);
  if (!sesion) {
    return res.status(401).json({ error: 'La sesión no es válida o ya expiró. Vuelve a iniciar sesión.' });
  }
  try {
    const r = await pool.query('SELECT id, id_rol, activo, nombre_completo FROM usuarios WHERE id = $1 LIMIT 1;', [
      sesion.id_usuario,
    ]);
    const usuario = r.rows[0];
    if (!usuario || !usuario.activo) {
      return res.status(401).json({ error: 'La cuenta no existe o está desactivada. Contacte al Administrador.' });
    }
    req.usuario = {
      id: Number(usuario.id),
      id_rol: Number(usuario.id_rol),
      nombre_completo: usuario.nombre_completo,
      id_linea: sesion.id_linea,
      id_turno: sesion.id_turno,
    };
    next();
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
}

/** Id del usuario de la sesión: el autor de toda escritura (los ids del cuerpo se ignoran). */
export function actorId(req: Request): number {
  if (!req.usuario) {
    const err = new Error('Sesión requerida. Inicia sesión para continuar.');
    (err as any).statusCode = 401;
    throw err;
  }
  return req.usuario.id;
}

/** Línea y turno elegidos al entrar (D5): obligatorios para capturar en estación. */
export function lineaTurnoSesion(req: Request): { id_linea: number; id_turno: number } {
  const u = req.usuario;
  if (!u?.id_linea || !u?.id_turno) {
    const err = new Error('Inicia sesión eligiendo línea y turno para registrar en la estación.');
    (err as any).statusCode = 400;
    throw err;
  }
  return { id_linea: u.id_linea, id_turno: u.id_turno };
}

/** Permisos del rol desde la BD (rol_permisos); si la BD no responde, la matriz en código. */
export async function permisosDeRol(idRol: number): Promise<string[]> {
  try {
    const dbRes = await pool.query(
      `SELECT p.codigo_permiso
       FROM permisos p
       JOIN rol_permisos rp ON p.id = rp.id_permiso
       WHERE rp.id_rol = $1;`,
      [idRol]
    );
    const permisos = dbRes.rows.map((r: any) => r.codigo_permiso);
    return permisos.length > 0 ? permisos : MATRIZ_PERMISOS_ROLES[idRol] || [];
  } catch {
    return MATRIZ_PERMISOS_ROLES[idRol] || [];
  }
}

// RN-14 / RNF-01b: deja pasar si el rol real del usuario de la sesión tiene alguno de los permisos
export function requireAnyPermission(codigos: string[]) {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (!req.usuario) {
        return res.status(401).json({ error: 'Sesión requerida. Inicia sesión para continuar.' });
      }
      const permisosRol = await permisosDeRol(req.usuario.id_rol);
      if (!codigos.some((c) => permisosRol.includes(c))) {
        return res.status(403).json({
          error: `Acceso denegado (RN-14): su rol no tiene permiso para esta acción (requiere ${codigos.join(' o ')}).`,
        });
      }
      next();
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  };
}

export function requirePermission(codigoPermiso: string) {
  return requireAnyPermission([codigoPermiso]);
}
