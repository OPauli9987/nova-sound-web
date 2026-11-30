import type { Response } from 'express';

// RNF-02: los errores llegan al usuario en español y sin texto técnico de PostgreSQL

// Mensajes por restricción conocida (nombre que PostgreSQL asigna a cada UNIQUE / FOREIGN KEY)
const MENSAJES_RESTRICCION: Record<string, string> = {
  ordenes_folio_key: 'El folio ya existe',
  ordenes_id_cliente_fkey: 'El cliente indicado no existe.',
  ordenes_id_modelo_fkey: 'El modelo indicado no existe.',
  ordenes_id_color_fkey: 'El color indicado no existe.',
  ordenes_id_linea_asignada_fkey: 'La línea indicada no existe.',
  ux_cierre_turno: 'Ese turno ya tiene un cierre registrado para esa línea y fecha.',
  ux_prueba_origen: 'Esa prueba reprobada ya fue re-probada.',
  ux_embarque_caja_activa: 'La caja ya está cargada en otro embarque.',
};

const MENSAJES_CODIGO: Record<string, { status: number; mensaje: string }> = {
  '23505': { status: 409, mensaje: 'Ya existe un registro con esos datos.' },
  '23503': { status: 400, mensaje: 'Uno de los datos hace referencia a un registro que no existe.' },
  '23514': { status: 400, mensaje: 'Algún dato no cumple las reglas del sistema (valor fuera de rango o no permitido).' },
  '23502': { status: 400, mensaje: 'Falta un dato obligatorio.' },
  '22P02': { status: 400, mensaje: 'Algún dato tiene un formato inválido.' },
  '22007': { status: 400, mensaje: 'La fecha indicada no es válida.' },
  '22008': { status: 400, mensaje: 'La fecha indicada no es válida.' },
  '22003': { status: 400, mensaje: 'Un número está fuera del rango permitido.' },
  '22001': { status: 400, mensaje: 'Un texto excede la longitud permitida.' },
};

export function traducirError(err: any): { status: number; mensaje: string } {
  if (err?.statusCode) return { status: err.statusCode, mensaje: err.message };
  if (err?.type === 'entity.parse.failed') return { status: 400, mensaje: 'El cuerpo de la petición no es JSON válido.' };

  const porCodigo = err?.code ? MENSAJES_CODIGO[String(err.code)] : undefined;
  if (porCodigo) {
    const porRestriccion = err.constraint ? MENSAJES_RESTRICCION[String(err.constraint)] : undefined;
    return { status: porCodigo.status, mensaje: porRestriccion ?? porCodigo.mensaje };
  }

  console.error('[Error interno]', err);
  return { status: 500, mensaje: 'Ocurrió un error interno en el servidor. Intente de nuevo; si persiste, avise al administrador.' };
}

export function responderError(res: Response, err: any) {
  const { status, mensaje } = traducirError(err);
  res.status(status).json({ error: mensaje });
}

export function errorConEstado(mensaje: string, statusCode: number) {
  const err = new Error(mensaje);
  (err as any).statusCode = statusCode;
  return err;
}

// DOC-01: fecha AAAA-MM-DD real y no anterior a hoy (hora local del servidor)
export function hoyLocal() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function esFechaValida(fecha: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return false;
  const [a, m, d] = fecha.split('-').map(Number);
  const f = new Date(a, m - 1, d);
  return f.getFullYear() === a && f.getMonth() === m - 1 && f.getDate() === d;
}
