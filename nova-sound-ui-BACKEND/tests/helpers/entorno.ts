// Entorno compartido de pruebas: PostgreSQL real en memoria (PGlite) con el esquema oficial,
// y sesión obtenida por el login real (token).
import fs from 'node:fs';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import request from 'supertest';
import { app } from '../../src/app.js';
import { setDbPool } from '../../src/config/db.js';

const dbDir = path.resolve(process.cwd(), '../database');

export async function crearEntorno() {
  const pg = new PGlite();
  const ejecutar = async (text: string, params?: any[]) => {
    const res = await pg.query(text, params);
    return { rows: res.rows as any[], rowCount: res.affectedRows ?? res.rows.length };
  };
  setDbPool({
    query: ejecutar,
    connect: async () => ({
      query: async (text: string, params?: any[]) => {
        const t = text.trim().toUpperCase();
        if (t === 'BEGIN' || t === 'COMMIT' || t === 'ROLLBACK') {
          await pg.exec(t);
          return { rows: [], rowCount: 0 };
        }
        return ejecutar(text, params);
      },
      release: () => {},
    }),
    on: () => {},
  });
  await pg.exec(fs.readFileSync(path.join(dbDir, 'schema_completo_actualizado.sql'), 'utf8'));
  await pg.exec(fs.readFileSync(path.join(dbDir, 'INSERTS_CATALOGOS_OFICIALES.sql'), 'utf8'));
  const migracion = path.join(dbDir, 'migracion_correcciones.sql');
  if (fs.existsSync(migracion)) await pg.exec(fs.readFileSync(migracion, 'utf8'));
  return { pg, api: request(app) };
}

/** Inicia sesión con el login real y devuelve el token (contraseña oficial 123456). */
export async function loginComo(usuario: string, linea = 1, turno = 1, contrasena = '123456'): Promise<string> {
  const res = await request(app).post('/api/auth/login').send({ login: usuario, contrasena, id_linea: linea, id_turno: turno });
  return res.body?.token;
}

export const bearer = (token: string) => `Bearer ${token}`;
