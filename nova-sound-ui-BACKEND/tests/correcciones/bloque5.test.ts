// Bloque 5 · Conteos por etapa, órdenes y cierre de turno (PLAN_CORRECCIONES.md)
// IDs: RF-33, CASO-02, INC-A, INC-D, F-12, RF-08, RF-29, F-02, DOC-10, DOC-01, RF-01, RF-02, DOC-09, RNF-02
import { describe, it, expect, beforeAll } from 'vitest';
import request from 'supertest';
import { app } from '../../src/app.js';
import { crearEntorno, loginComo, bearer } from '../helpers/entorno.js';

const TODO_OK = { valida_encendido: true, valida_audio: true, valida_carga: true, valida_bluetooth: true };
const FALLA = { ...TODO_OK, valida_carga: false, id_defecto: 5 };
// Fecha del servidor de BD (CURRENT_DATE en UTC), la misma que usa el test de integración del equipo
const hoy = () => new Date().toISOString().split('T')[0];

describe('Bloque 5 · Conteos, órdenes y cierre de turno', () => {
  let pg: Awaited<ReturnType<typeof crearEntorno>>['pg'];
  const tk: Record<string, string> = {};
  let folio = 0;

  const como = (quien: string) => ({
    get: (url: string) => request(app).get(url).set('Authorization', bearer(tk[quien])),
    post: (url: string) => request(app).post(url).set('Authorization', bearer(tk[quien])),
    patch: (url: string) => request(app).patch(url).set('Authorization', bearer(tk[quien])),
  });
  const nuevaOrden = (extra: Record<string, unknown> = {}) =>
    como('subgerente_ns').post('/api/ordenes').send({
      folio: `ORD-B5-${++folio}`, id_cliente: 1, id_modelo: 3, id_color: 1, cantidad: 10, fecha_compromiso: '2030-01-15', id_linea_asignada: 1, ...extra,
    });
  const orden = async (extra: Record<string, unknown> = {}) => (await nuevaOrden(extra)).body.data.id as number;
  const ensamblar = (quien: string, idOrden: number, cantidad: number) =>
    como(quien).post('/api/ensamble/conteo').send({ id_orden: idOrden, cantidad });
  const probar = (quien: string, idOrden: number, checks: Record<string, unknown> = TODO_OK) =>
    como(quien).post('/api/pruebas/evaluar').send({ id_orden: idOrden, ...checks });

  beforeAll(async () => {
    ({ pg } = await crearEntorno());
    tk.operador_ns = await loginComo('operador_ns', 1, 1);
    tk.op_l3 = await loginComo('operador_ns', 3, 1);
    tk.lider_l2 = await loginComo('lider_ns', 2, 1);
    tk.lider_l3 = await loginComo('lider_ns', 3, 1);
    for (const u of ['calidad_ns', 'subgerente_ns', 'gerente_prod_ns', 'admin_ns']) tk[u] = await loginComo(u, 1, 1);
  });

  // ---------------------------------------------------------------- Ensamble (F-02, DOC-10, RF-33)
  it('F-02: no se ensambla más que lo pendiente de la orden', async () => {
    const o = await orden({ cantidad: 10 });
    const r = { primero: (await ensamblar('operador_ns', o, 8)).status, excede: (await ensamblar('operador_ns', o, 3)).status, justo: (await ensamblar('operador_ns', o, 2)).status };
    expect(r).toEqual({ primero: 201, excede: 400, justo: 201 });
  });

  it('F-02: solo órdenes asignadas a la línea de la sesión y no canceladas', async () => {
    const sinLinea = await orden({ id_linea_asignada: null });
    const otraLinea = await orden({ id_linea_asignada: 2 });
    const cancelada = await orden();
    await como('subgerente_ns').patch(`/api/ordenes/${cancelada}`).send({ motivo: 'Ajuste de prueba (B7 exige motivo)', estado: 'Cancelada' });
    const r = {
      sinLinea: (await ensamblar('operador_ns', sinLinea, 1)).status,
      otraLinea: (await ensamblar('operador_ns', otraLinea, 1)).status,
      cancelada: (await ensamblar('operador_ns', cancelada, 1)).status,
    };
    expect(r).toEqual({ sinLinea: 400, otraLinea: 400, cancelada: 400 });
  });

  it('DOC-10: el defecto se liga a su orden y no supera lo ensamblado', async () => {
    const a = await orden();
    const b = await orden();
    await ensamblar('operador_ns', a, 3);
    await ensamblar('operador_ns', b, 3);
    const ok = await como('operador_ns').post('/api/ensamble/defecto').send({ id_orden: a, id_defecto: 1, cantidad: 2, motivo: 'Rayón en carcasa' });
    const demas = await como('operador_ns').post('/api/ensamble/defecto').send({ id_orden: a, id_defecto: 1, cantidad: 2, motivo: 'Excede lo ensamblado' });
    const inexistente = await como('operador_ns').post('/api/ensamble/defecto').send({ id_orden: a, id_defecto: 9999, cantidad: 1, motivo: 'No existe' });
    const ordenDelDefecto = (await pg.query<any>('SELECT e.id_orden FROM defectos_ensamble d JOIN ensamble e ON e.id = d.id_ensamble WHERE d.id = $1', [ok.body.data?.id])).rows[0]?.id_orden;
    expect({ ok: ok.status, demas: demas.status, inexistente: inexistente.status, ordenDelDefecto }).toEqual({ ok: 201, demas: 400, inexistente: 400, ordenDelDefecto: a });
  });

  // ---------------------------------------------------------------- Prueba (RF-33, CASO-02)
  it('RF-33: no se prueban más piezas que las ensambladas', async () => {
    const o = await orden();
    await ensamblar('operador_ns', o, 2);
    const r = [(await probar('operador_ns', o)).status, (await probar('operador_ns', o, FALLA)).status, (await probar('operador_ns', o)).status];
    expect(r).toEqual([201, 200, 400]);
  });

  it('CASO-02: una re-prueba no duplica "probadas" y cada reprobada se re-prueba una vez', async () => {
    const o = await orden();
    await ensamblar('operador_ns', o, 2);
    const falla = await probar('operador_ns', o, FALLA);
    const idReprobada = (await pg.query<any>("SELECT id FROM prueba_funcional WHERE id_orden = $1 AND estado_prueba = 'Reprobada'", [o])).rows[0].id;
    const reprueba = await probar('operador_ns', o, { ...TODO_OK, id_prueba_origen: idReprobada });
    const otraVez = await probar('operador_ns', o, { ...TODO_OK, id_prueba_origen: idReprobada });
    const m = (await como('gerente_prod_ns').get(`/api/turnos/metricas?fecha=${hoy()}&id_turno=1&id_linea=1&id_orden=${o}`)).body;
    expect({ falla: falla.status, reprueba: reprueba.status, otraVez: otraVez.status }).toEqual({ falla: 200, reprueba: 201, otraVez: 409 });
    expect({ ensambladas: m.piezas_ensambladas, probadas: m.piezas_probadas }).toEqual({ ensambladas: 2, probadas: 1 });
  });

  // ---------------------------------------------------------------- Cierre de turno (INC-A, INC-D, RF-08, RF-29)
  it('INC-D: un turno no se cierra dos veces', async () => {
    const r1 = await como('lider_l2').post('/api/turnos/cierre').send({ fecha: hoy() });
    const r2 = await como('lider_l2').post('/api/turnos/cierre').send({ fecha: hoy() });
    expect([r1.status, r2.status]).toEqual([201, 409]);
  });

  let idCierreL3 = 0;
  it('INC-A: el cierre explica la diferencia por etapa', async () => {
    const o = await orden({ id_linea_asignada: 3, cantidad: 10 });
    await ensamblar('op_l3', o, 6);
    await probar('op_l3', o, FALLA); // 1 reprobada pendiente
    const series: string[] = [];
    for (let i = 0; i < 4; i++) series.push((await probar('op_l3', o)).body.numero_serie);
    const dictamen = (s: string, id: number, id_defectos?: number[]) =>
      como('calidad_ns').post('/api/unidades/calidad/dictamen').send({ numero_serie: s, id_estado_calidad: id, id_defectos });
    await dictamen(series[0], 1); // liberada sin empacar
    await dictamen(series[1], 2, [1]); // retrabajo
    await dictamen(series[2], 3, [1]); // retención
    // series[3] queda pendiente de Calidad
    const r = await como('lider_l3').post('/api/turnos/cierre').send({ fecha: hoy() });
    idCierreL3 = r.body.cierre?.id;
    expect(r.status).toBe(201);
    expect(r.body.cierre).toMatchObject({
      piezas_ensambladas: 6,
      piezas_probadas: 5,
      piezas_liberadas: 1,
      piezas_reprobadas_pendientes: 1,
      piezas_retrabajo: 1,
      piezas_retencion: 1,
      piezas_pendientes_calidad: 1,
      piezas_liberadas_sin_empacar: 1,
      piezas_empacadas_sin_embarcar: 0,
    });
  });

  it('RF-29: el CSV del cierre trae el objetivo real y el cumplimiento (liberadas ÷ objetivo)', async () => {
    await como('subgerente_ns').post('/api/objetivos').send({ fecha: hoy(), id_turno: 1, id_linea: 3, id_modelo: 3, cantidad_objetivo: 10 });
    const csv = (await como('gerente_prod_ns').get(`/api/turnos/cierres/${idCierreL3}/exportar`)).text;
    const [encabezado, fila] = csv.replace('﻿', '').split('\n');
    const col = (nombre: string) => fila.split(',')[encabezado.split(',').indexOf(nombre)];
    expect({ objetivo: col('Objetivo'), cumplimiento: col('Cumplimiento %') }).toEqual({ objetivo: '10', cumplimiento: '10.0' });
  });

  it('RF-08: la corrección captura valores y guarda el antes y el después', async () => {
    const sinValores = await como('lider_l3').post('/api/autorizaciones/solicitar')
      .send({ tipo: 'CORRECCION_CIERRE_TURNO', id_referencia: idCierreL3, motivo: 'Faltó registrar una liberación' });
    const sol = await como('lider_l3').post('/api/autorizaciones/solicitar')
      .send({ tipo: 'CORRECCION_CIERRE_TURNO', id_referencia: idCierreL3, motivo: 'Faltó registrar una liberación', valores_corregidos: { piezas_liberadas: 2 } });
    const ok = await como('gerente_prod_ns').patch(`/api/autorizaciones/${sol.body.solicitud?.id}/resolver`).send({ estado: 'APROBADA', comentario_resolucion: 'De acuerdo' });
    const cierre = (await pg.query<any>('SELECT piezas_liberadas, diferencia_balance, estado FROM cierres_turno WHERE id = $1', [idCierreL3])).rows[0];
    const bit = (await pg.query<any>(
      "SELECT valor_anterior, valor_nuevo, id_autorizacion FROM bitacora WHERE entidad = 'cierres_turno' AND id_registro_afectado = $1 AND id_autorizacion IS NOT NULL ORDER BY id DESC LIMIT 1",
      [idCierreL3])).rows[0];
    expect([sinValores.status, sol.status, ok.status]).toEqual([400, 201, 200]);
    expect(cierre).toEqual({ piezas_liberadas: 2, diferencia_balance: 4, estado: 'Corregido' });
    expect(JSON.parse(bit.valor_anterior).piezas_liberadas).toBe(1);
    expect(JSON.parse(bit.valor_nuevo).piezas_liberadas).toBe(2);
    expect(bit.id_autorizacion).toBe(sol.body.solicitud.id);
  });

  // ---------------------------------------------------------------- Órdenes (DOC-01, RF-01, RF-02, DOC-09)
  it('DOC-01: fecha pasada → 400; folio repetido → 409 "El folio ya existe"', async () => {
    const pasada = await nuevaOrden({ fecha_compromiso: '2020-01-01' });
    const invalida = await nuevaOrden({ fecha_compromiso: 'no-es-fecha' });
    const repetido = await nuevaOrden({ folio: 'ORD-B5-1' });
    expect([pasada.status, invalida.status, repetido.status]).toEqual([400, 400, 409]);
    expect(repetido.body.error).toBe('El folio ya existe');
  });

  it('RF-01: la importación deja entrar las filas buenas y reporta las malas', async () => {
    const r = await como('subgerente_ns').post('/api/ordenes/importar').send({
      csv: [
        'folio,id_cliente,id_modelo,id_color,cantidad,fecha_compromiso',
        'ORD-IMP-B5-1,1,3,1,10,2030-02-01',
        'ORD-IMP-B5-2,1,3,1,0,2030-02-01',
        'ORD-IMP-B5-3,1,3,1,10,2030-02-01',
        'ORD-IMP-B5-1,1,3,1,10,2030-02-01',
        'ORD-IMP-B5-4,1,99,1,10,2030-02-01',
      ].join('\n'),
    });
    const guardadas = (await pg.query<any>("SELECT folio FROM ordenes WHERE folio LIKE 'ORD-IMP-B5-%' ORDER BY folio")).rows.map((x: any) => x.folio);
    expect(r.status).toBe(201);
    expect(r.body.total_importadas).toBe(2);
    expect(r.body.rechazadas.map((x: any) => x.fila)).toEqual([3, 5, 6]);
    expect(guardadas).toEqual(['ORD-IMP-B5-1', 'ORD-IMP-B5-3']);
  });

  it('RF-02: asignar deja la orden "Asignada"; reasignar exige motivo; el primer ensamble la pasa a "En Proceso"', async () => {
    const o = await orden({ id_linea_asignada: null });
    const asig = await como('subgerente_ns').patch(`/api/ordenes/${o}/asignar-linea`).send({ id_linea: 1 });
    const sinMotivo = await como('subgerente_ns').patch(`/api/ordenes/${o}/asignar-linea`).send({ id_linea: 2 });
    const conMotivo = await como('subgerente_ns').patch(`/api/ordenes/${o}/asignar-linea`).send({ id_linea: 1, motivo: 'Balanceo de carga entre líneas' });
    await ensamblar('operador_ns', o, 1);
    const estado = (await pg.query<any>('SELECT estado FROM ordenes WHERE id = $1', [o])).rows[0].estado;
    expect([asig.status, asig.body.data?.estado, sinMotivo.status, conMotivo.status, estado]).toEqual([200, 'Asignada', 400, 200, 'En Proceso']);
  });

  // ---------------------------------------------------------------- Errores (RNF-02)
  it('RNF-02: un dato repetido en catálogo responde 409 en español, no 500 técnico', async () => {
    const r = await como('admin_ns').post('/api/catalogos/colores').send({ nombre_color: 'Negro' });
    expect(r.status).toBe(409);
    expect(r.body.error).not.toMatch(/duplicate|violates|constraint/i);
  });
});
