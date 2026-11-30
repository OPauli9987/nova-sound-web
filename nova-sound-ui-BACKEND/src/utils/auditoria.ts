// RN-12 / RNF-04: única forma de escribir en la bitácora.
// Se le pasa el mismo cliente de BD que hace el cambio, así el registro queda en la misma transacción cuando la hay.
// La bitácora es de solo lectura en la BD (trigger trg_bitacora_inmutable): solo admite INSERT.

type Ejecutor = { query: (sql: string, params?: unknown[]) => Promise<unknown> };

export interface Auditoria {
  id_usuario: number;
  modulo: string;
  accion: string;
  entidad?: string | null;
  id_registro?: number | null;
  antes?: unknown;
  despues?: unknown;
  motivo?: string | null;
  id_autorizacion?: number | null;
}

const texto = (v: unknown) => (v === undefined || v === null ? null : typeof v === 'string' ? v : JSON.stringify(v));

export async function registrarAuditoria(db: Ejecutor, a: Auditoria) {
  await db.query(
    `INSERT INTO bitacora (id_usuario, modulo, accion, entidad, id_registro_afectado, valor_anterior, valor_nuevo, motivo, id_autorizacion)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [
      a.id_usuario,
      a.modulo,
      a.accion,
      a.entidad ?? null,
      a.id_registro ?? null,
      texto(a.antes),
      texto(a.despues),
      a.motivo ?? null,
      a.id_autorizacion ?? null,
    ]
  );
}
