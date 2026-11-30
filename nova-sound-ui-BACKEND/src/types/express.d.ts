// Usuario de la sesión, cargado por requireAuth desde la BD a partir del token.
export interface UsuarioSesion {
  id: number;
  id_rol: number;
  nombre_completo: string;
  id_linea: number | null;
  id_turno: number | null;
}

declare global {
  namespace Express {
    interface Request {
      usuario?: UsuarioSesion;
    }
  }
}
