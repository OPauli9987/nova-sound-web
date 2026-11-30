// Bloque 6 · Pantallas con datos reales (PLAN_CORRECCIONES.md)
// IDs: RF-05, RF-06, RF-26, RF-27, RF-28, RF-15, RF-31, RF-24, RF-32, DOC-07, RF-03 (+ INC-A / RF-29 de B5)
import { describe, it, expect, beforeAll } from 'vitest';
import request from 'supertest';
import { app } from '../../src/app.js';
import { crearEntorno, loginComo, bearer } from '../helpers/entorno.js';

const TODO_OK = { valida_encendido: true, valida_audio: true, valida_carga: true, valida_bluetooth: true };
// Fecha de la BD (CURRENT_DATE en UTC), igual que en B5
const hoy = () => new Date().toISOString().split('T')[0];

describe('Bloque 6 · Pantallas con datos reales', () => {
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
      folio: `ORD-B6-${++folio}`, id_cliente: 1, id_modelo: 3, id_color: 1, cantidad: 30, fecha_compromiso: '2030-01-15', id_linea_asignada: 1, ...extra,
    })).body.data.id as number;
  /** Ensambla, prueba y (opcional) libera n piezas de una orden con el operador de la línea indicada. */
  const producir = async (op: string, idOrden: number, n: number, liberar: number) => {
    await como(op).post('/api/ensamble/conteo').send({ id_orden: idOrden, cantidad: n });
    const series: string[] = [];
    for (let i = 0; i < n; i++) series.push((await como(op).post('/api/pruebas/evaluar').send({ id_orden: idOrden, ...TODO_OK })).body.numero_serie);
    for (const s of series.slice(0, liberar)) {
      await como('calidad_ns').post('/api/unidades/calidad/dictamen').send({ numero_serie: s, id_estado_calidad: 1 });
    }
    return series;
  };

  beforeAll(async () => {
    ({ pg } = await crearEntorno());
    tk.op_l1 = await loginComo('operador_ns', 1, 1);
    tk.op_l2 = await loginComo('operador_ns', 2, 1);
    tk.lider_l2 = await loginComo('lider_ns', 2, 1);
    for (const u of ['calidad_ns', 'almacen_ns', 'subgerente_ns', 'gerente_prod_ns', 'admin_ns']) tk[u] = await loginComo(u, 1, 1);
  });

  // ---------------------------------------------------------------- Reportes (RF-26, RF-27, RF-28, RF-15)
  it('RF-27: el reporte cuenta todas las unidades (150) y el filtro de fecha cambia el resultado', async () => {
    const o = await orden({ cantidad: 200 });
    await pg.exec(`
      WITH p AS (
        INSERT INTO prueba_funcional (id_orden, id_linea, id_turno, id_usuario, valida_encendido, valida_audio, valida_carga, valida_bluetooth, estado_prueba)
        SELECT ${o}, 1, 1, 1, TRUE, TRUE, TRUE, TRUE, 'Aprobada' FROM generate_series(1, 150)
        RETURNING id
      )
      INSERT INTO unidades (id_prueba, id_orden, id_linea, id_turno, numero_serie, id_estado_calidad, id_modelo, id_color)
      SELECT id, ${o}, 1, 1, 'NS-B6-' || id, 1, 3, 1 FROM p;
    `);
    const deLaOrden = (await como('gerente_prod_ns').get(`/api/reportes/distribucion-calidad?id_orden=${o}`)).body;
    const futuro = (await como('gerente_prod_ns').get(`/api/reportes/distribucion-calidad?id_orden=${o}&fecha_desde=2099-01-01`)).body;
    const hoyMismo = (await como('gerente_prod_ns').get(`/api/reportes/distribucion-calidad?id_orden=${o}&fecha_desde=${hoy()}&fecha_hasta=${hoy()}`)).body;
    expect([deLaOrden.total_unidades, futuro.total_unidades, hoyMismo.total_unidades]).toEqual([150, 0, 150]);
  });

  it('RF-28 / RF-15: rechazo por modelo, línea o turno y Pareto con filtro de fecha', async () => {
    const porLinea = await como('gerente_prod_ns').get('/api/reportes/distribucion-calidad?agrupar_por=linea');
    const paretoFuturo = await como('gerente_prod_ns').get('/api/reportes/pareto-defectos?fecha_desde=2099-01-01');
    expect(porLinea.status).toBe(200);
    expect(Array.isArray(porLinea.body)).toBe(true);
    expect(porLinea.body[0]).toHaveProperty('porcentaje_rechazo');
    expect(porLinea.body[0]).toHaveProperty('nombre_grupo');
    expect(paretoFuturo.body).toEqual([]);
  });

  // ---------------------------------------------------------------- Objetivos (RF-05, RF-06, RF-26) + cierre (INC-A, RF-29)
  it('RF-26 / RF-06: producción real contra objetivo (cumplimiento = liberadas ÷ objetivo)', async () => {
    await como('subgerente_ns').post('/api/objetivos').send({ fecha: hoy(), id_turno: 1, id_linea: 2, id_modelo: 3, cantidad_objetivo: 8 });
    const o = await orden({ id_linea_asignada: 2 });
    await producir('op_l2', o, 4, 1);
    const r = await como('gerente_prod_ns').get(`/api/reportes/produccion-vs-objetivo?fecha_desde=${hoy()}&fecha_hasta=${hoy()}&id_linea=2`);
    const m = (await como('gerente_prod_ns').get(`/api/turnos/metricas?fecha=${hoy()}&id_turno=1&id_linea=2`)).body;
    expect(r.status).toBe(200);
    expect(r.body.filas[0]).toMatchObject({ id_linea: 2, id_turno: 1, id_modelo: 3, objetivo: 8, ensambladas: 4, probadas: 4, liberadas: 1, cumplimiento_pct: 12.5 });
    expect(r.body.por_orden.find((x: any) => x.id_orden === o)).toMatchObject({ ensambladas: 4, liberadas: 1 });
    expect({ objetivo: m.objetivo, cumplimiento: m.cumplimiento_pct }).toEqual({ objetivo: 8, cumplimiento: 12.5 });
  });

  it('RF-29 / INC-A: la lista de cierres trae objetivo y cumplimiento reales', async () => {
    const c = await como('lider_l2').post('/api/turnos/cierre').send({ fecha: hoy() });
    const lista = (await como('gerente_prod_ns').get('/api/turnos/cierres')).body;
    const fila = lista.find((x: any) => x.id === c.body.cierre?.id);
    expect({ objetivo: fila?.objetivo_turno, cumplimiento: fila?.cumplimiento_pct }).toEqual({ objetivo: 8, cumplimiento: 12.5 });
  });

  // ---------------------------------------------------------------- RF-03: avance de la orden
  it('RF-03: avance por etapa y faltante del pedido sin duplicarlo entre órdenes', async () => {
    await pg.exec(`
      INSERT INTO pedido (id, folio, id_cliente, fecha_pedido, fecha_compromiso, estado) VALUES (60, 'PED-B6-060', 1, CURRENT_DATE, CURRENT_DATE + 30, 'En Producción');
      INSERT INTO pedido_detalle (id_pedido, id_modelo, id_color, cantidad_solicitada) VALUES (60, 3, 1, 50);
    `);
    const a = await orden({ id_pedido: 60, cantidad: 30 });
    const b = await orden({ id_pedido: 60, cantidad: 20 });
    await producir('op_l1', a, 2, 2);
    const lista = (await como('subgerente_ns').get('/api/ordenes')).body;
    const filaA = lista.find((x: any) => x.id === a);
    const filaB = lista.find((x: any) => x.id === b);
    expect(filaA).toMatchObject({ cantidad_ensamblada: 2, cantidad_probada: 2, cantidad_aprobada: 2, faltante_orden: 28, faltante_pedido: 48, ordenes_en_pedido: 2 });
    expect(filaB).toMatchObject({ faltante_orden: 20, faltante_pedido: 48, ordenes_en_pedido: 2 });
  });

  // ---------------------------------------------------------------- RF-24: cajas por cliente
  it('RF-24: almacén consulta cajas preparadas, pendientes y embarcadas por cliente', async () => {
    const r = await como('almacen_ns').get('/api/reportes/cajas-por-cliente');
    expect(r.status).toBe(200);
    expect(r.body[0]).toEqual(expect.objectContaining({
      cajas_en_preparacion: expect.any(Number),
      cajas_pendientes_embarque: expect.any(Number),
      cajas_en_embarque_programado: expect.any(Number),
      cajas_embarcadas: expect.any(Number),
    }));
  });

  // ---------------------------------------------------------------- RF-32: Sistema
  it('RF-32: usuario creado, editado y dado de baja persiste en la BD', async () => {
    const alta = await como('admin_ns').post('/api/usuarios').send({ nomina: 'NS-B6-001', nombre_completo: 'Usuario B6', usuario_login: 'usuario_b6', contrasena: 'Clave-B6-2026', id_rol: 1 });
    const edicion = await como('admin_ns').patch(`/api/usuarios/${alta.body.id}`).send({ nombre_completo: 'Usuario B6 Editado', id_rol: 4 });
    const fila = (await pg.query<any>('SELECT nombre_completo, id_rol FROM usuarios WHERE id = $1', [alta.body.id])).rows[0];
    const antesDeBaja = await request(app).post('/api/auth/login').send({ login: 'usuario_b6', contrasena: 'Clave-B6-2026' });
    await como('admin_ns').patch(`/api/usuarios/${alta.body.id}/toggle-activo`).send({});
    const despuesDeBaja = await request(app).post('/api/auth/login').send({ login: 'usuario_b6', contrasena: 'Clave-B6-2026' });
    expect([alta.status, edicion.status]).toEqual([201, 200]);
    expect(edicion.body).not.toHaveProperty('contrasena_hash');
    expect(fila).toEqual({ nombre_completo: 'Usuario B6 Editado', id_rol: 4 });
    expect([antesDeBaja.status, despuesDeBaja.status]).toEqual([200, 403]); // el login responde 403 a cuentas desactivadas
  });

  it('RF-32: los catálogos se editan y se desactivan (sin borrar)', async () => {
    const color = (await como('admin_ns').post('/api/catalogos/colores').send({ nombre_color: 'Verde B6' })).body;
    const desactivar = await como('admin_ns').patch(`/api/catalogos/colores/${color.id}`).send({ activo: false });
    const cliente = await como('admin_ns').patch('/api/catalogos/clientes/3').send({ requisitos_empaque: 'Sello de seguridad y etiqueta QR' });
    const defecto = await como('admin_ns').patch('/api/catalogos/defectos/1').send({ severidad: 'Mayor' });
    const operador = await como('op_l1').patch('/api/catalogos/colores/1').send({ activo: false });
    const colores = (await como('admin_ns').get('/api/catalogos/colores')).body;
    expect([desactivar.status, cliente.status, defecto.status, operador.status]).toEqual([200, 200, 200, 403]);
    expect(colores.find((c: any) => c.id === color.id)?.activo).toBe(false);
    expect(cliente.body.requisitos_empaque).toBe('Sello de seguridad y etiqueta QR');
  });

  it('RF-32: cambiar la capacidad de NS-PRO a 5 → la caja acepta 5 y rechaza la 6.ª', async () => {
    const o = await orden({ cantidad: 10 });
    const series = await producir('op_l1', o, 6, 6);
    const cap = await como('admin_ns').patch('/api/catalogos/modelos/3').send({ capacidad_caja: 5 });
    const caja = (await como('almacen_ns').post('/api/cajas').send({ id_cliente: 1, id_modelo: 3, id_color: 1 })).body.data.id;
    const estados: number[] = [];
    for (const s of series) estados.push((await como('almacen_ns').post('/api/cajas/empacar-serie').send({ id_caja: caja, numero_serie: s })).status);
    await como('admin_ns').patch('/api/catalogos/modelos/3').send({ capacidad_caja: 6 }); // se restaura para no afectar otras pruebas
    expect(cap.status).toBe(200);
    expect(estados).toEqual([201, 201, 201, 201, 201, 400]);
  });

  it('RF-32: los parámetros se leen y editan por API', async () => {
    const lista = (await como('admin_ns').get('/api/parametros')).body;
    const p = lista.find((x: any) => x.clave === 'TIEMPO_META_CIERRE_MIN');
    const r = await como('admin_ns').patch(`/api/parametros/${p.id}`).send({ valor: '20' });
    const fila = (await pg.query<any>('SELECT valor FROM parametros_sistema WHERE id = $1', [p.id])).rows[0];
    expect(r.status).toBe(200);
    expect(fila.valor).toBe('20');
  });

  // ---------------------------------------------------------------- DOC-07: respaldo
  it('DOC-07 / D6: el respaldo descarga las tablas y registra el resultado real', async () => {
    const r = await como('admin_ns').post('/api/respaldos').send({ exitoso: false });
    const log = (await pg.query<any>('SELECT exitoso, archivo_respaldo, id_usuario FROM respaldos_log ORDER BY id DESC LIMIT 1')).rows[0];
    const idAdmin = (await pg.query<any>("SELECT id FROM usuarios WHERE usuario_login = 'admin_ns'")).rows[0].id;
    const contenido = JSON.parse(r.text);
    expect(r.status).toBe(200);
    expect(r.headers['content-disposition']).toContain('attachment');
    expect(Array.isArray(contenido.tablas.unidades)).toBe(true);
    expect(contenido.tablas.unidades.length).toBeGreaterThanOrEqual(150);
    expect(log).toEqual({ exitoso: true, archivo_respaldo: contenido.archivo, id_usuario: idAdmin });
  });
});
