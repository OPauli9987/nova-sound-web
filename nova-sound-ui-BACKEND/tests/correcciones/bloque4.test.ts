// Bloque 4 · Prueba funcional y datos de la unidad (PLAN_CORRECCIONES.md)
// IDs: RF-09, RN-03, F-04, RF-10, RF-11
import { describe, it, expect, beforeAll } from 'vitest';
import request from 'supertest';
import { app } from '../../src/app.js';
import { crearEntorno, loginComo, bearer } from '../helpers/entorno.js';

const TODO_OK = { valida_encendido: true, valida_audio: true, valida_carga: true, valida_bluetooth: true };

describe('Bloque 4 · Prueba funcional y datos de la unidad', () => {
  let pg: Awaited<ReturnType<typeof crearEntorno>>['pg'];
  const tk: Record<string, string> = {};
  let folio = 0;

  const como = (quien: string) => ({
    get: (url: string) => request(app).get(url).set('Authorization', bearer(tk[quien])),
    post: (url: string) => request(app).post(url).set('Authorization', bearer(tk[quien])),
    patch: (url: string) => request(app).patch(url).set('Authorization', bearer(tk[quien])),
  });

  /** Orden NS-PRO (modelo 3) color 1, asignada a L1, con n piezas ensambladas. */
  const orden = async (n: number) => {
    const o = await como('subgerente_ns').post('/api/ordenes').send({
      folio: `ORD-B4-${++folio}`, id_cliente: 1, id_modelo: 3, id_color: 1, cantidad: 50, fecha_compromiso: '2030-01-15', id_linea_asignada: 1,
    });
    if (n > 0) await como('operador_ns').post('/api/ensamble/conteo').send({ id_orden: o.body.data.id, cantidad: n });
    return o.body.data.id as number;
  };
  const probar = (idOrden: number, checks: Partial<typeof TODO_OK> = {}, extra: Record<string, unknown> = {}) =>
    como('operador_ns').post('/api/pruebas/evaluar').send({ id_orden: idOrden, ...TODO_OK, ...checks, ...extra });
  const pruebasDe = async (idOrden: number) =>
    (await pg.query<any>('SELECT valida_encendido, valida_audio, valida_carga, valida_bluetooth, estado_prueba FROM prueba_funcional WHERE id_orden = $1 ORDER BY id', [idOrden])).rows;
  const unidadesDe = async (idOrden: number) =>
    (await pg.query<any>('SELECT COUNT(*)::int n FROM unidades WHERE id_orden = $1', [idOrden])).rows[0].n;

  beforeAll(async () => {
    ({ pg } = await crearEntorno());
    for (const u of ['operador_ns', 'subgerente_ns', 'gerente_prod_ns']) tk[u] = await loginComo(u, 1, 1);
  });

  it('RF-09 / F-04: carga en falso sin defecto → 400 y sin serie', async () => {
    const o = await orden(1);
    const r = await probar(o, { valida_carga: false });
    expect(r.status).toBe(400);
    expect(r.body.numero_serie).toBeUndefined();
    expect(await unidadesDe(o)).toBe(0);
  });

  it('RF-09 / RF-11: carga en falso con defecto → reprobada, sin serie y se guarda lo que llegó', async () => {
    const o = await orden(1);
    const r = await probar(o, { valida_carga: false }, { id_defecto: 5 });
    expect(r.status).toBe(200); // el equipo responde 200 cuando no se emite serie
    expect(r.body.numero_serie ?? null).toBeNull();
    expect(await pruebasDe(o)).toEqual([
      { valida_encendido: true, valida_audio: true, valida_carga: false, valida_bluetooth: true, estado_prueba: 'Reprobada' },
    ]);
    expect(await unidadesDe(o)).toBe(0);
  });

  it('RF-11: reprobar con un defecto que no existe → 400 (no error técnico)', async () => {
    const o = await orden(1);
    const r = await probar(o, { valida_audio: false }, { id_defecto: 9999 });
    expect(r.status).toBe(400);
  });

  it('RF-10 / F-04: los 4 en verdadero → serie y prueba aprobada con los 4 guardados', async () => {
    const o = await orden(1);
    const r = await probar(o);
    expect(r.status).toBe(201);
    expect(r.body.numero_serie).toMatch(/^NS-PRO-\d{6}-\d{4}$/);
    expect(await pruebasDe(o)).toEqual([{ ...TODO_OK, estado_prueba: 'Aprobada' }]);
  });

  it('RN-03: no se cambia modelo ni color de una orden con unidades; sin unidades sí', async () => {
    const conUnidad = await orden(1);
    await probar(conUnidad);
    const sinUnidad = await orden(0);
    const r = {
      modelo: (await como('subgerente_ns').patch(`/api/ordenes/${conUnidad}`).send({ motivo: 'Ajuste de prueba (B7 exige motivo)', id_modelo: 1 })).status,
      color: (await como('subgerente_ns').patch(`/api/ordenes/${conUnidad}`).send({ motivo: 'Ajuste de prueba (B7 exige motivo)', id_color: 2 })).status,
      otroDato: (await como('subgerente_ns').patch(`/api/ordenes/${conUnidad}`).send({ motivo: 'Ajuste de prueba (B7 exige motivo)', cantidad: 60 })).status,
      ordenSinUnidades: (await como('subgerente_ns').patch(`/api/ordenes/${sinUnidad}`).send({ motivo: 'Ajuste de prueba (B7 exige motivo)', id_modelo: 1, id_color: 2 })).status,
    };
    expect(r).toEqual({ modelo: 409, color: 409, otroDato: 200, ordenSinUnidades: 200 });
  });

  it('RN-03: la serie conserva el modelo y color con que nació aunque la orden cambie', async () => {
    const o = await orden(1);
    const serie = (await probar(o)).body.numero_serie;
    const antes = (await como('gerente_prod_ns').get(`/api/unidades/trazabilidad/${serie}`)).body.unidad;
    await pg.query('UPDATE ordenes SET id_modelo = 1, id_color = 2 WHERE id = $1', [o]);
    const despues = (await como('gerente_prod_ns').get(`/api/unidades/trazabilidad/${serie}`)).body.unidad;
    const fila = (await pg.query<any>('SELECT id_modelo, id_color FROM unidades WHERE numero_serie = $1', [serie])).rows[0];
    expect(fila).toEqual({ id_modelo: 3, id_color: 1 });
    expect({ modelo: despues.nombre_modelo, color: despues.nombre_color }).toEqual({ modelo: antes.nombre_modelo, color: antes.nombre_color });
  });

  it('RN-03: pruebas simultáneas → series distintas', async () => {
    const o = await orden(5);
    const rs = await Promise.all([1, 2, 3, 4, 5].map(() => probar(o)));
    const series = rs.map((r) => r.body.numero_serie);
    expect(rs.map((r) => r.status)).toEqual([201, 201, 201, 201, 201]);
    expect(new Set(series).size).toBe(5);
  });
});
