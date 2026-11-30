// Bloque 8 · Detalles y faltantes (PLAN_CORRECCIONES.md)
// IDs: RNF-07, DOC-03, RN-08, RNF-05, DOC-08 (+ cancelar embarque de B3 y monitoreo de Sistema de B6)
import { describe, it, expect, beforeAll } from 'vitest';
import request from 'supertest';
import { app } from '../../src/app.js';
import { crearEntorno, loginComo, bearer } from '../helpers/entorno.js';

const TODO_OK = { valida_encendido: true, valida_audio: true, valida_carga: true, valida_bluetooth: true };
const hoy = () => new Date().toISOString().split('T')[0];

describe('Bloque 8 · Detalles y faltantes', () => {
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
      folio: `ORD-B8-${++folio}`, id_cliente: 1, id_modelo: 3, id_color: 1, cantidad: 60, fecha_compromiso: '2030-01-15', id_linea_asignada: 1, ...extra,
    })).body.data.id as number;
  const mantenimiento = async (activo: boolean) => {
    const p = (await pg.query<any>("SELECT id FROM parametros_sistema WHERE clave = 'SISTEMA_MODO_MANTENIMIENTO'")).rows[0];
    return como('admin_ns').patch(`/api/parametros/${p.id}`).send({ valor: String(activo) });
  };

  beforeAll(async () => {
    ({ pg } = await crearEntorno());
    await pg.exec(`
      INSERT INTO pedido (id, folio, id_cliente, fecha_pedido, fecha_compromiso, estado) VALUES (80, 'PED-B8-080', 1, CURRENT_DATE, CURRENT_DATE + 30, 'En Producción');
      UPDATE parametros_sistema SET valor = 'Ventana de mantenimiento programada' WHERE clave = 'MENSAJE_MANTENIMIENTO';
    `);
    tk.op_l1 = await loginComo('operador_ns', 1, 1);
    tk.op_l2 = await loginComo('operador_ns', 2, 1);
    for (const u of ['calidad_ns', 'almacen_ns', 'subgerente_ns', 'gerente_prod_ns', 'admin_ns', 'lider_ns']) tk[u] = await loginComo(u, 1, 1);
  });

  // ---------------------------------------------------------------- RNF-07
  it('RNF-07: en mantenimiento se rechazan capturas (503 con el mensaje); consultas y admin siguen', async () => {
    const o = await orden();
    expect((await mantenimiento(true)).status).toBe(200);
    const captura = await como('op_l1').post('/api/ensamble/conteo').send({ id_orden: o, cantidad: 1 });
    const consulta = await como('gerente_prod_ns').get('/api/ordenes');
    const health = await request(app).get('/api/health');
    const apagar = await mantenimiento(false);
    const despues = await como('op_l1').post('/api/ensamble/conteo').send({ id_orden: o, cantidad: 1 });
    expect(captura.status).toBe(503);
    expect(captura.body.error).toContain('Ventana de mantenimiento programada');
    expect([consulta.status, health.body.modo_mantenimiento, apagar.status, despues.status]).toEqual([200, true, 200, 201]);
  });

  // ---------------------------------------------------------------- DOC-03
  it('DOC-03: el reporte de ensamble se exporta a CSV con los filtros aplicados', async () => {
    const o1 = await orden();
    const o2 = await orden({ id_linea_asignada: 2 });
    await como('op_l1').post('/api/ensamble/conteo').send({ id_orden: o1, cantidad: 3 });
    await como('op_l2').post('/api/ensamble/conteo').send({ id_orden: o2, cantidad: 4 });
    const l1 = await como('lider_ns').get(`/api/ensamble/exportar?id_linea=1&fecha_desde=${hoy()}&fecha_hasta=${hoy()}`);
    const futuro = await como('lider_ns').get('/api/ensamble/exportar?fecha_desde=2099-01-01');
    expect(l1.status).toBe(200);
    expect(l1.headers['content-type']).toContain('text/csv');
    expect(l1.text).toContain('ORD-B8-2');
    expect(l1.text).not.toContain('ORD-B8-3');
    expect(futuro.text.trim().split('\n').length).toBe(1); // solo encabezado
  });

  // ---------------------------------------------------------------- Cancelar embarque (B3)
  it('Cancelar embarque: queda Cancelado, libera sus cajas y guarda el motivo; despachado → 409', async () => {
    const o = await orden();
    await como('op_l1').post('/api/ensamble/conteo').send({ id_orden: o, cantidad: 2 });
    const series: string[] = [];
    for (let i = 0; i < 2; i++) series.push((await como('op_l1').post('/api/pruebas/evaluar').send({ id_orden: o, ...TODO_OK })).body.numero_serie);
    for (const s of series) await como('calidad_ns').post('/api/unidades/calidad/dictamen').send({ numero_serie: s, id_estado_calidad: 1 });
    const cajaCerrada = async (s: string) => {
      const c = (await como('almacen_ns').post('/api/cajas').send({ id_cliente: 1, id_modelo: 3, id_color: 1 })).body.data.id;
      await como('almacen_ns').post('/api/cajas/empacar-serie').send({ id_caja: c, numero_serie: s });
      await como('almacen_ns').patch(`/api/cajas/${c}/cerrar`).send({});
      return c;
    };
    const c1 = await cajaCerrada(series[0]);
    const c2 = await cajaCerrada(series[1]);
    const nuevo = async (ref: string) =>
      (await como('almacen_ns').post('/api/embarques').send({ referencia_embarque: ref, id_pedido: 80, id_cliente: 1, id_transportista: 1, fecha_programada: '2030-01-20' })).body.id;
    const e1 = await nuevo('EMB-B8-1');
    const e2 = await nuevo('EMB-B8-2');
    await como('almacen_ns').post('/api/embarques/asignar-caja').send({ id_embarque: e1, id_caja: c1 });
    await como('almacen_ns').post('/api/embarques/asignar-caja').send({ id_embarque: e2, id_caja: c2 });
    await como('almacen_ns').patch(`/api/embarques/${e2}/despachar`).send({});

    const sinMotivo = await como('almacen_ns').patch(`/api/embarques/${e1}/cancelar`).send({});
    const ok = await como('almacen_ns').patch(`/api/embarques/${e1}/cancelar`).send({ motivo: 'El cliente pospuso la entrega' });
    const despachado = await como('almacen_ns').patch(`/api/embarques/${e2}/cancelar`).send({ motivo: 'Intento tardío' });
    const estado = (await pg.query<any>('SELECT estado FROM embarque WHERE id = $1', [e1])).rows[0].estado;
    const cajasActivas = (await pg.query<any>('SELECT COUNT(*)::int n FROM embarque_caja WHERE id_embarque = $1 AND fecha_retiro IS NULL', [e1])).rows[0].n;
    const hist = (await pg.query<any>("SELECT detalle FROM embarque_historial WHERE id_embarque = $1 AND operacion = 'Cancelación de embarque'", [e1])).rows[0];
    const reasignar = await como('almacen_ns').post('/api/embarques/asignar-caja').send({ id_embarque: await nuevo('EMB-B8-3'), id_caja: c1 });
    expect([sinMotivo.status, ok.status, despachado.status]).toEqual([400, 200, 409]);
    expect([estado, cajasActivas]).toEqual(['Cancelado', 0]);
    expect(hist.detalle).toContain('El cliente pospuso la entrega');
    expect(reasignar.status).toBe(201); // la caja quedó libre para otro embarque
  });

  // ---------------------------------------------------------------- Monitoreo de Sistema (B6)
  it('Sistema: el resumen de monitoreo trae datos reales', async () => {
    const r = await como('admin_ns').get('/api/sistema/resumen');
    const usuarios = (await pg.query<any>('SELECT COUNT(*) FILTER (WHERE activo)::int a FROM usuarios')).rows[0].a;
    const operador = await como('op_l1').get('/api/sistema/resumen');
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ usuarios_activos: usuarios, base_datos: 'OK', modo_mantenimiento: false });
    expect(r.body).toHaveProperty('movimientos_bitacora_hoy');
    expect(r.body).toHaveProperty('ultimo_respaldo');
    expect(operador.status).toBe(403);
  });

  // ---------------------------------------------------------------- RNF-05 / DOC-08
  it('RNF-05 / DOC-08: 50 peticiones simultáneas (capturas y reportes) responden bien y rápido', async () => {
    const o = await orden({ cantidad: 1000 });
    const tiempos: number[] = [];
    const medir = async (p: () => request.Test) => {
      const t0 = Date.now();
      const r = await p();
      tiempos.push(Date.now() - t0);
      return r.status;
    };
    const peticiones = Array.from({ length: 50 }, (_, i) =>
      i % 2 === 0
        ? medir(() => como('op_l1').post('/api/ensamble/conteo').send({ id_orden: o, cantidad: 1 }))
        : medir(() => como('gerente_prod_ns').get(`/api/reportes/distribucion-calidad?fecha_desde=${hoy()}`))
    );
    const estados = await Promise.all(peticiones);
    tiempos.sort((a, b) => a - b);
    const p95 = tiempos[Math.floor(tiempos.length * 0.95) - 1];
    expect(estados.every((s) => s === 200 || s === 201)).toBe(true);
    expect(p95).toBeLessThan(2000);
  });
});
