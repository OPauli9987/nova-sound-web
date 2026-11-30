// Bloque 3 · Reglas de negocio en el backend: empaque, embarque y calidad (PLAN_CORRECCIONES.md)
// IDs: RF-17, RN-13, RF-23, RNF-03, RF-21, RF-22, RF-12, RN-02, F-10, INC-B, INC-C
import { describe, it, expect, beforeAll } from 'vitest';
import request from 'supertest';
import { app } from '../../src/app.js';
import { crearEntorno, loginComo, bearer } from '../helpers/entorno.js';

const SOUNDCORP = 1;
const TECHBEAT = 3;
const APROBADA = 1;
const RETRABAJO = 2;
const RETENCION = 3;
const SCRAP = 4;

describe('Bloque 3 · Reglas de empaque, embarque y calidad', () => {
  let pg: Awaited<ReturnType<typeof crearEntorno>>['pg'];
  const tk: Record<string, string> = {};
  let folio = 0;

  const como = (quien: string) => ({
    post: (url: string) => request(app).post(url).set('Authorization', bearer(tk[quien])),
    patch: (url: string) => request(app).patch(url).set('Authorization', bearer(tk[quien])),
  });

  /** Orden asignada a L1, n piezas ensambladas y probadas (aprobadas en prueba, sin dictamen). */
  const unidades = async (n: number, cliente = SOUNDCORP) => {
    const o = await como('subgerente_ns').post('/api/ordenes').send({
      folio: `ORD-B3-${++folio}`, id_cliente: cliente, id_modelo: 3, id_color: 1, cantidad: 50, fecha_compromiso: '2030-01-15', id_linea_asignada: 1,
    });
    await como('operador_ns').post('/api/ensamble/conteo').send({ id_orden: o.body.data.id, cantidad: n });
    const series: string[] = [];
    for (let i = 0; i < n; i++) {
      const p = await como('operador_ns').post('/api/pruebas/evaluar')
        .send({ id_orden: o.body.data.id, valida_encendido: true, valida_audio: true, valida_carga: true, valida_bluetooth: true });
      series.push(p.body.numero_serie);
    }
    return series;
  };
  const dictaminar = (serie: string, estado: number, id_defectos?: number[]) =>
    como('calidad_ns').post('/api/unidades/calidad/dictamen').send({ numero_serie: serie, id_estado_calidad: estado, id_defectos, comentarios: 'B3' });
  const caja = async (cliente = SOUNDCORP) => (await como('almacen_ns').post('/api/cajas').send({ id_cliente: cliente, id_modelo: 3, id_color: 1 })).body.data.id as number;
  const empacar = (idCaja: number, serie: string) => como('almacen_ns').post('/api/cajas/empacar-serie').send({ id_caja: idCaja, numero_serie: serie });
  const cerrar = (idCaja: number) => como('almacen_ns').patch(`/api/cajas/${idCaja}/cerrar`).send({});
  const cajaCerradaCon = async (series: string[]) => {
    const c = await caja();
    for (const s of series) await empacar(c, s);
    await cerrar(c);
    return c;
  };
  let ref = 0;
  const embarque = async (extra: Record<string, unknown> = {}) =>
    como('almacen_ns').post('/api/embarques').send({
      referencia_embarque: `EMB-B3-${++ref}`, id_pedido: 1, id_cliente: SOUNDCORP, id_transportista: 1, fecha_programada: '2030-01-20', ...extra,
    });
  const asignar = (idEmb: number, idCaja: number) => como('almacen_ns').post('/api/embarques/asignar-caja').send({ id_embarque: idEmb, id_caja: idCaja });

  beforeAll(async () => {
    ({ pg } = await crearEntorno());
    await pg.exec(`
      INSERT INTO pedido (id, folio, id_cliente, fecha_pedido, fecha_compromiso, estado) VALUES
        (1, 'PED-SOUNDCORP-001', 1, CURRENT_DATE, CURRENT_DATE + 30, 'En Producción'),
        (2, 'PED-TECHBEAT-001', 3, CURRENT_DATE, CURRENT_DATE + 30, 'En Producción');
      SELECT setval('pedido_id_seq', 2);
    `);
    for (const u of ['operador_ns', 'calidad_ns', 'almacen_ns', 'sup_almacen_ns', 'subgerente_ns']) tk[u] = await loginComo(u, 1, 1);
  });

  it('RF-17 / INC-B: una unidad de otro cliente no entra en la caja', async () => {
    const [s] = await unidades(1, TECHBEAT);
    await dictaminar(s, APROBADA);
    const r = await empacar(await caja(SOUNDCORP), s);
    expect(r.status).toBe(409);
  });

  it('RN-13: Scrap es final; Aprobada no salta a Scrap; no se repite el mismo estado', async () => {
    const [a, b, c] = await unidades(3);
    await dictaminar(a, SCRAP, [2]);
    await dictaminar(b, APROBADA);
    await dictaminar(c, APROBADA);
    const r = {
      scrapAAprobada: (await dictaminar(a, APROBADA)).status,
      scrapARetrabajo: (await dictaminar(a, RETRABAJO, [1])).status,
      aprobadaAScrap: (await dictaminar(b, SCRAP, [2])).status,
      aprobadaAAprobada: (await dictaminar(c, APROBADA)).status,
    };
    expect(r).toEqual({ scrapAAprobada: 409, scrapARetrabajo: 409, aprobadaAScrap: 409, aprobadaAAprobada: 409 });
  });

  it('RN-13 / F-06: retrabajo → nueva inspección → Aprobada sigue permitido', async () => {
    const [s] = await unidades(1);
    expect((await dictaminar(s, RETRABAJO, [1])).status).toBe(200);
    expect((await dictaminar(s, APROBADA)).status).toBe(200);
  });

  it('RF-12: retención, retrabajo y scrap exigen defecto; se aceptan varios', async () => {
    const [s, t] = await unidades(2);
    const sinDefecto = await dictaminar(s, RETENCION);
    const defectoInexistente = await dictaminar(t, RETENCION, [999]);
    const dos = await dictaminar(s, RETENCION, [1, 3]);
    const n = (await pg.query<any>(
      `SELECT COUNT(*)::int n FROM detalle_defectos_unidad d
       JOIN inspecciones_calidad i ON i.id = d.id_inspeccion JOIN unidades u ON u.id = i.id_unidad
       WHERE u.numero_serie = $1`, [s])).rows[0].n;
    expect(sinDefecto.status).toBe(400);
    expect(defectoInexistente.status).toBe(400);
    expect(dos.status).toBe(200);
    expect(n).toBe(2);
  });

  it('RF-23 / RNF-03: un embarque despachado no se modifica ni se vuelve a despachar', async () => {
    const series = await unidades(3);
    for (const s of series) await dictaminar(s, APROBADA);
    const c1 = await cajaCerradaCon(series.slice(0, 2));
    const c2 = await cajaCerradaCon(series.slice(2));
    const e = (await embarque()).body.id;
    await asignar(e, c1);
    expect((await como('almacen_ns').patch(`/api/embarques/${e}/despachar`).send({})).status).toBe(200);
    const r = {
      asignarOtraCaja: (await asignar(e, c2)).status,
      quitarCaja: (await como('almacen_ns').post('/api/embarques/retirar-caja').send({ id_embarque: e, id_caja: c1, motivo: 'Después de la salida' })).status,
      despacharOtraVez: (await como('almacen_ns').patch(`/api/embarques/${e}/despachar`).send({})).status,
      editar: (await como('almacen_ns').patch(`/api/embarques/${e}`).send({ id_transportista: 2 })).status,
      cambiarEstadoUnidadEmbarcada: (await dictaminar(series[0], RETENCION, [7])).status,
    };
    expect(r).toEqual({ asignarOtraCaja: 409, quitarCaja: 409, despacharOtraVez: 409, editar: 409, cambiarEstadoUnidadEmbarcada: 409 });
  });

  it('F-10: la misma caja no puede estar en dos embarques activos', async () => {
    const [s] = await unidades(1);
    await dictaminar(s, APROBADA);
    const c = await cajaCerradaCon([s]);
    const e1 = (await embarque()).body.id;
    const e2 = (await embarque()).body.id;
    expect((await asignar(e1, c)).status).toBe(201);
    expect((await asignar(e2, c)).status).toBe(409);
  });

  it('RF-21: pedido obligatorio, existente y del mismo cliente; referencia única', async () => {
    const r = {
      sinPedido: (await embarque({ id_pedido: undefined })).status,
      pedidoInexistente: (await embarque({ id_pedido: 'PED-NO-EXISTE' })).status,
      pedidoDeOtroCliente: (await embarque({ id_pedido: 2 })).status,
      porFolio: (await embarque({ id_pedido: 'PED-SOUNDCORP-001' })).status,
      referenciaRepetida: (await embarque({ referencia_embarque: 'EMB-B3-1' })).status,
    };
    const pedidosCreados = (await pg.query<any>("SELECT COUNT(*)::int n FROM pedido WHERE folio = 'PED-NO-EXISTE'")).rows[0].n;
    expect(r).toEqual({ sinPedido: 400, pedidoInexistente: 400, pedidoDeOtroCliente: 400, porFolio: 201, referenciaRepetida: 409 });
    expect(pedidosCreados).toBe(0);
  });

  it('RF-22: la edición del embarque se guarda en BD y quitar una caja exige motivo', async () => {
    const [s] = await unidades(1);
    await dictaminar(s, APROBADA);
    const c = await cajaCerradaCon([s]);
    const e = (await embarque()).body.id;
    const ed = await como('almacen_ns').patch(`/api/embarques/${e}`).send({ id_transportista: 2, observaciones: 'Cambio de transportista' });
    const fila = (await pg.query<any>('SELECT id_transportista, observaciones FROM embarque WHERE id = $1', [e])).rows[0];
    await asignar(e, c);
    const sinMotivo = await como('almacen_ns').post('/api/embarques/retirar-caja').send({ id_embarque: e, id_caja: c, motivo: '' });
    const conMotivo = await como('almacen_ns').post('/api/embarques/retirar-caja').send({ id_embarque: e, id_caja: c, motivo: 'El cliente dividió el envío' });
    expect(ed.status).toBe(200);
    expect(fila).toEqual({ id_transportista: 2, observaciones: 'Cambio de transportista' });
    expect(sinMotivo.status).toBe(400);
    expect(conMotivo.status).toBe(200);
  });

  it('INC-C / RN-02: una unidad retenida después de empacar sigue bloqueando el despacho', async () => {
    const [s] = await unidades(1);
    await dictaminar(s, APROBADA);
    const c = await cajaCerradaCon([s]);
    const e = (await embarque()).body.id;
    await asignar(e, c);
    expect((await dictaminar(s, RETENCION, [7])).status).toBe(200);
    const r = await como('almacen_ns').patch(`/api/embarques/${e}/despachar`).send({});
    expect(r.status).toBe(400);
    expect(r.body.error).toContain('Incidente C');
  });
});
