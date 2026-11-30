// Bloque 7 · Auditoría (PLAN_CORRECCIONES.md)
// IDs: RN-12, RNF-04, DOC-06, DOC-02, RF-30, RNF-08
import { describe, it, expect, beforeAll } from 'vitest';
import request from 'supertest';
import { app } from '../../src/app.js';
import { crearEntorno, loginComo, bearer } from '../helpers/entorno.js';

const hoy = () => new Date().toISOString().split('T')[0];

describe('Bloque 7 · Auditoría', () => {
  let pg: Awaited<ReturnType<typeof crearEntorno>>['pg'];
  const tk: Record<string, string> = {};
  let folio = 0;

  const como = (quien: string) => ({
    get: (url: string) => request(app).get(url).set('Authorization', bearer(tk[quien])),
    post: (url: string) => request(app).post(url).set('Authorization', bearer(tk[quien])),
    patch: (url: string) => request(app).patch(url).set('Authorization', bearer(tk[quien])),
  });
  const orden = async (extra: Record<string, unknown> = {}) =>
    (await como('subgerente_ns').post('/api/ordenes').send({
      folio: `ORD-B7-${++folio}`, id_cliente: 1, id_modelo: 3, id_color: 1, cantidad: 20, fecha_compromiso: '2030-01-15', id_linea_asignada: 1, ...extra,
    })).body.data.id as number;
  /** Último registro de bitácora de una entidad y registro. */
  const ultimaBitacora = async (entidad: string, id: number) =>
    (await pg.query<any>(
      'SELECT accion, valor_anterior, valor_nuevo, motivo, id_usuario FROM bitacora WHERE entidad = $1 AND id_registro_afectado = $2 ORDER BY id DESC LIMIT 1',
      [entidad, id]
    )).rows[0];
  const rechaza = async (sql: string) => {
    try {
      await pg.query(sql);
      return 'permitido';
    } catch (e: any) {
      return String(e.message);
    }
  };

  beforeAll(async () => {
    ({ pg } = await crearEntorno());
    tk.lider_l2 = await loginComo('lider_ns', 2, 1);
    for (const u of ['subgerente_ns', 'gerente_prod_ns', 'admin_ns']) tk[u] = await loginComo(u, 1, 1);
  });

  // ---------------------------------------------------------------- DOC-06 / RNF-08
  it('DOC-06: la bitácora y los historiales no se pueden modificar ni borrar', async () => {
    const o = await orden();
    const r = {
      updateBitacora: await rechaza(`UPDATE bitacora SET motivo = 'alterado' WHERE id = (SELECT MIN(id) FROM bitacora)`),
      deleteBitacora: await rechaza('DELETE FROM bitacora WHERE id = (SELECT MIN(id) FROM bitacora)'),
      updateHistorial: await rechaza(`UPDATE historial_ordenes SET comentario = 'alterado' WHERE id_orden = ${o}`),
    };
    expect(r.updateBitacora).toContain('solo lectura');
    expect(r.deleteBitacora).toContain('solo lectura');
    expect(r.updateHistorial).toContain('solo lectura');
  });

  it('RNF-08: borrar una orden con historial se rechaza (no se borra en cascada)', async () => {
    const o = await orden();
    const resultado = await rechaza(`DELETE FROM ordenes WHERE id = ${o}`);
    const historial = (await pg.query<any>('SELECT COUNT(*)::int n FROM historial_ordenes WHERE id_orden = $1', [o])).rows[0].n;
    expect(resultado).not.toBe('permitido');
    expect(historial).toBeGreaterThan(0);
  });

  // ---------------------------------------------------------------- RN-12 / RNF-04
  it('RN-12: editar una orden exige motivo y la bitácora guarda antes, después y motivo', async () => {
    const o = await orden({ cantidad: 20 });
    const sinMotivo = await como('subgerente_ns').patch(`/api/ordenes/${o}`).send({ cantidad: 25 });
    const conMotivo = await como('subgerente_ns').patch(`/api/ordenes/${o}`).send({ cantidad: 25, motivo: 'El cliente amplió el pedido' });
    const b = await ultimaBitacora('ordenes', o);
    expect([sinMotivo.status, conMotivo.status]).toEqual([400, 200]);
    expect(JSON.parse(b.valor_anterior).cantidad).toBe(20);
    expect(JSON.parse(b.valor_nuevo).cantidad).toBe(25);
    expect(b.motivo).toBe('El cliente amplió el pedido');
  });

  it('RN-12: cancelar una orden queda en la BD con motivo', async () => {
    const o = await orden();
    const r = await como('subgerente_ns').patch(`/api/ordenes/${o}`).send({ estado: 'Cancelada', motivo: 'Pedido cancelado por el cliente' });
    const estado = (await pg.query<any>('SELECT estado FROM ordenes WHERE id = $1', [o])).rows[0].estado;
    const b = await ultimaBitacora('ordenes', o);
    expect([r.status, estado]).toEqual([200, 'Cancelada']);
    expect(b.motivo).toBe('Pedido cancelado por el cliente');
    expect(JSON.parse(b.valor_nuevo).estado).toBe('Cancelada');
  });

  it('RNF-04: parámetros, baja de usuario y objetivos quedan en bitácora con antes y después', async () => {
    const p = (await pg.query<any>("SELECT id, valor FROM parametros_sistema WHERE clave = 'POLITICA_RETENCION_ANOS'")).rows[0];
    await como('admin_ns').patch(`/api/parametros/${p.id}`).send({ valor: '3' });
    const bp = await ultimaBitacora('parametros_sistema', p.id);

    const u = (await como('admin_ns').post('/api/usuarios').send({ nomina: 'NS-B7-001', nombre_completo: 'Usuario B7', usuario_login: 'usuario_b7', contrasena: 'Clave-B7-2026', id_rol: 1 })).body;
    await como('admin_ns').patch(`/api/usuarios/${u.id}/toggle-activo`).send({});
    const bu = await ultimaBitacora('usuarios', u.id);

    const obj = { fecha: hoy(), id_turno: 1, id_linea: 3, id_modelo: 3 };
    const o1 = (await como('subgerente_ns').post('/api/objetivos').send({ ...obj, cantidad_objetivo: 10 })).body.data;
    await como('subgerente_ns').post('/api/objetivos').send({ ...obj, cantidad_objetivo: 12 });
    const bo = await ultimaBitacora('objetivos', o1.id);

    expect([bp.valor_anterior, bp.valor_nuevo]).toEqual([String(p.valor), '3']);
    expect([JSON.parse(bu.valor_anterior).activo, JSON.parse(bu.valor_nuevo).activo]).toEqual([true, false]);
    expect([JSON.parse(bo.valor_anterior).cantidad_objetivo, JSON.parse(bo.valor_nuevo).cantidad_objetivo]).toEqual([10, 12]);
  });

  // ---------------------------------------------------------------- DOC-02
  it('DOC-02: la orden tiene línea de tiempo consultable', async () => {
    const o = await orden({ id_linea_asignada: null });
    await como('subgerente_ns').patch(`/api/ordenes/${o}/asignar-linea`).send({ id_linea: 1 });
    const r = await como('subgerente_ns').get(`/api/ordenes/${o}/historial`);
    expect(r.status).toBe(200);
    expect(r.body.map((e: any) => e.accion)).toEqual(['Registro de Orden', 'Asignación de Línea']);
    expect(r.body[0]).toHaveProperty('usuario_nombre');
    expect(r.body[1]).toMatchObject({ estado_anterior: 'Programada', estado_nuevo: 'Asignada' });
  });

  // ---------------------------------------------------------------- RF-30
  it('RF-30: la bitácora se filtra y se pagina (más de 100 registros)', async () => {
    await pg.exec(`
      INSERT INTO bitacora (id_usuario, modulo, accion, entidad, motivo)
      SELECT 1, 'PruebaB7', 'Registro masivo ' || g, 'prueba_b7', 'carga de prueba' FROM generate_series(1, 120) g;
    `);
    const pag3 = await como('gerente_prod_ns').get('/api/bitacora?modulo=PruebaB7&pagina=3&por_pagina=50');
    const futuro = await como('gerente_prod_ns').get('/api/bitacora?fecha_desde=2099-01-01');
    expect(pag3.status).toBe(200);
    expect(pag3.body.total).toBe(120);
    expect(pag3.body.filas.length).toBe(20);
    expect(futuro.body.total).toBe(0);
  });

  it('RF-30: las autorizaciones muestran quién pidió, quién autorizó y el antes y después', async () => {
    const c = (await como('lider_l2').post('/api/turnos/cierre').send({ fecha: hoy() })).body.cierre;
    const sol = (await como('lider_l2').post('/api/autorizaciones/solicitar')
      .send({ tipo: 'CORRECCION_CIERRE_TURNO', id_referencia: c.id, motivo: 'Faltó una pieza liberada', valores_corregidos: { piezas_liberadas: 1 } })).body.solicitud;
    await como('gerente_prod_ns').patch(`/api/autorizaciones/${sol.id}/resolver`).send({ estado: 'APROBADA', comentario_resolucion: 'De acuerdo' });
    const lista = (await como('gerente_prod_ns').get('/api/autorizaciones')).body;
    const fila = lista.find((x: any) => x.id === sol.id);
    expect(fila).toMatchObject({ nombre_solicitante: expect.stringContaining('Líder'), nombre_autorizador: expect.stringContaining('Gerente') });
    expect(JSON.parse(fila.valor_anterior).piezas_liberadas).toBe(0);
    expect(JSON.parse(fila.valor_nuevo).piezas_liberadas).toBe(1);
  });
});
