// Bloque 2 · Permisos, roles y autorizaciones (PLAN_CORRECCIONES.md)
// IDs: RN-14, RN-09, RN-11, ROL-01..09, F-09, RF-19, RNF-01b
import { describe, it, expect, beforeAll } from 'vitest';
import request from 'supertest';
import { app } from '../../src/app.js';
import { crearEntorno, loginComo, bearer } from '../helpers/entorno.js';

const USUARIOS = ['operador_ns', 'lider_ns', 'calidad_ns', 'almacen_ns', 'sup_almacen_ns', 'subgerente_ns', 'gerente_prod_ns', 'gerente_planta_ns', 'admin_ns'];
const X = 999999; // ids inexistentes: si el permiso pasa, el handler responde 400/404/409/500, nunca 403

describe('Bloque 2 · Permisos, roles y autorizaciones', () => {
  let pg: Awaited<ReturnType<typeof crearEntorno>>['pg'];
  const tk: Record<string, string> = {}; // por login
  const porRol: Record<number, string> = {}; // por id_rol

  // Producción mínima: una unidad aprobada, empacada en una caja cerrada
  const unidadEnCajaCerrada = async (folio: string) => {
    const o = await request(app).post('/api/ordenes').set('Authorization', bearer(tk.subgerente_ns))
      .send({ folio, id_cliente: 1, id_modelo: 3, id_color: 1, cantidad: 5, fecha_compromiso: '2030-01-15', id_linea_asignada: 1 });
    await request(app).post('/api/ensamble/conteo').set('Authorization', bearer(tk.operador_ns)).send({ id_orden: o.body.data.id, cantidad: 1 });
    const p = await request(app).post('/api/pruebas/evaluar').set('Authorization', bearer(tk.operador_ns))
      .send({ id_orden: o.body.data.id, valida_encendido: true, valida_audio: true, valida_carga: true, valida_bluetooth: true });
    await request(app).post('/api/unidades/calidad/dictamen').set('Authorization', bearer(tk.calidad_ns)).send({ numero_serie: p.body.numero_serie, id_estado_calidad: 1 });
    const caja = await request(app).post('/api/cajas').set('Authorization', bearer(tk.almacen_ns)).send({ id_cliente: 1, id_modelo: 3, id_color: 1 });
    await request(app).post('/api/cajas/empacar-serie').set('Authorization', bearer(tk.almacen_ns)).send({ id_caja: caja.body.data.id, numero_serie: p.body.numero_serie });
    await request(app).patch(`/api/cajas/${caja.body.data.id}/cerrar`).set('Authorization', bearer(tk.almacen_ns)).send({});
    const idUnidad = (await pg.query<any>('SELECT id FROM unidades WHERE numero_serie = $1', [p.body.numero_serie])).rows[0].id;
    return { idCaja: caja.body.data.id as number, idUnidad: idUnidad as number };
  };

  beforeAll(async () => {
    ({ pg } = await crearEntorno());
    for (let i = 0; i < USUARIOS.length; i++) {
      tk[USUARIOS[i]] = await loginComo(USUARIOS[i], 1, 1);
      porRol[i + 1] = tk[USUARIOS[i]];
    }
  });

  it('RN-14 / ROL-01..09: matriz de escrituras × 9 roles (solo pasan los roles del caso)', async () => {
    const escrituras: [string, string, number[]][] = [
      ['post', '/api/ensamble/conteo', [1, 2]],
      ['post', '/api/ensamble/defecto', [1, 2]],
      ['post', '/api/pruebas/evaluar', [1, 2]], // D4: operador y líder; el inspector solo dictamina
      ['post', '/api/unidades/calidad/dictamen', [3]],
      ['post', '/api/unidades/dictaminar', [3]],
      ['post', '/api/cajas', [4, 5]],
      ['post', '/api/cajas/empacar-serie', [4, 5]],
      ['patch', `/api/cajas/${X}/cerrar`, [4, 5]],
      ['post', `/api/cajas/${X}/retirar-unidad`, [5]],
      ['post', '/api/ordenes', [6, 7]],
      ['post', '/api/ordenes/importar', [6, 7]],
      ['patch', `/api/ordenes/${X}`, [6, 7]],
      ['put', `/api/ordenes/${X}`, [6, 7]],
      ['patch', `/api/ordenes/${X}/asignar-linea`, [6, 7]],
      ['post', '/api/objetivos', [6, 7]],
      ['post', '/api/embarques', [4, 5]],
      ['post', '/api/embarques/asignar-caja', [4, 5]],
      ['post', '/api/embarques/retirar-caja', [4, 5]],
      ['patch', `/api/embarques/${X}/despachar`, [4, 5]],
      ['post', '/api/turnos/cierre', [2]], // D3: cierra el líder
      ['patch', `/api/turnos/cierres/${X}/corregir`, [6, 7]],
      ['post', '/api/catalogos/modelos', [9]],
      ['post', '/api/catalogos/colores', [9]],
      ['post', '/api/catalogos/defectos', [9]],
      ['post', '/api/catalogos/clientes', [9]],
      ['post', '/api/usuarios', [9]],
      ['patch', `/api/usuarios/${X}/toggle-activo`, [9]],
      ['patch', `/api/parametros/${X}`, [9]],
      ['post', '/api/respaldos', [9]],
    ];
    const difieren: string[] = [];
    for (const [m, url, permitidos] of escrituras) {
      for (let rol = 1; rol <= 9; rol++) {
        const s = (await (request(app) as any)[m](url).set('Authorization', bearer(porRol[rol])).send({})).status;
        const pasa = s !== 403;
        if (pasa !== permitidos.includes(rol)) difieren.push(`${m.toUpperCase()} ${url} rol ${rol} → ${s}`);
      }
    }
    expect(difieren).toEqual([]);
  });

  it('D4 / D3: el inspector no hace pruebas funcionales y el subgerente no cierra turnos', async () => {
    const prueba = await request(app).post('/api/pruebas/evaluar').set('Authorization', bearer(tk.calidad_ns))
      .send({ id_orden: 1, valida_encendido: true, valida_audio: true, valida_carga: true, valida_bluetooth: true });
    const cierre = await request(app).post('/api/turnos/cierre').set('Authorization', bearer(tk.subgerente_ns)).send({});
    expect(prueba.status).toBe(403);
    expect(cierre.status).toBe(403);
  });

  it('RN-09 / RN-11: cada solicitud la pide y la autoriza solo el rol del caso', async () => {
    const { idCaja } = await unidadEnCajaCerrada('ORD-B2-SOL');
    const cierre = await request(app).post('/api/turnos/cierre').set('Authorization', bearer(tk.lider_ns)).send({ fecha: '2026-11-28' });
    const idCierre = cierre.body.cierre?.id;
    const pedir = (rol: number, tipo: string, ref: number) =>
      request(app).post('/api/autorizaciones/solicitar').set('Authorization', bearer(porRol[rol])).send({ tipo, id_referencia: ref, motivo: 'Prueba de matriz B2', valores_corregidos: { piezas_liberadas: 0 } }); // B5: la corrección lleva valores
    const resolver = async (rolSolicita: number, rolAutoriza: number, tipo: string, ref: number) => {
      const sol = await pedir(rolSolicita, tipo, ref);
      return (await request(app).patch(`/api/autorizaciones/${sol.body.solicitud?.id}/resolver`).set('Authorization', bearer(porRol[rolAutoriza]))
        .send({ estado: 'RECHAZADA', comentario_resolucion: 'Prueba B2' })).status;
    };
    const difieren: string[] = [];
    for (let rol = 1; rol <= 9; rol++) {
      const r1 = (await pedir(rol, 'REAPERTURA_CAJA', idCaja)).status;
      if ((r1 < 400) !== [4, 5].includes(rol)) difieren.push(`solicitar reapertura rol ${rol} → ${r1}`);
      const r2 = (await pedir(rol, 'CORRECCION_CIERRE_TURNO', idCierre)).status;
      if ((r2 < 400) !== [2].includes(rol)) difieren.push(`solicitar corrección rol ${rol} → ${r2}`);
      if (rol !== 4) {
        const r3 = await resolver(4, rol, 'REAPERTURA_CAJA', idCaja);
        if ((r3 < 400) !== [5].includes(rol)) difieren.push(`autorizar reapertura rol ${rol} → ${r3}`);
      }
      if (rol !== 2) {
        const r4 = await resolver(2, rol, 'CORRECCION_CIERRE_TURNO', idCierre);
        if ((r4 < 400) !== [6, 7].includes(rol)) difieren.push(`autorizar corrección rol ${rol} → ${r4}`);
      }
    }
    const otroTipo = await pedir(4, 'RETRABAJO_ESPECIAL', idCaja);
    expect(difieren).toEqual([]);
    expect(otroTipo.status).toBe(400);
  });

  it('RN-09 / RN-11: nadie autoriza su propia solicitud', async () => {
    const { idCaja } = await unidadEnCajaCerrada('ORD-B2-AUTO');
    const sol = await request(app).post('/api/autorizaciones/solicitar').set('Authorization', bearer(tk.sup_almacen_ns))
      .send({ tipo: 'REAPERTURA_CAJA', id_referencia: idCaja, motivo: 'Me la pido yo' });
    const r = await request(app).patch(`/api/autorizaciones/${sol.body.solicitud?.id}/resolver`).set('Authorization', bearer(tk.sup_almacen_ns))
      .send({ estado: 'APROBADA', comentario_resolucion: 'Me la apruebo yo' });
    expect(sol.status).toBe(201);
    expect(r.status).toBe(403);
  });

  it('F-09 / RF-19: retirar unidad solo después de una reapertura autorizada', async () => {
    const { idCaja, idUnidad } = await unidadEnCajaCerrada('ORD-B2-RET');
    const cerrada = await request(app).post(`/api/cajas/${idCaja}/retirar-unidad`).set('Authorization', bearer(tk.sup_almacen_ns))
      .send({ id_unidad: idUnidad, motivo: 'Retiro sin reapertura' });
    const sol = await request(app).post('/api/autorizaciones/solicitar').set('Authorization', bearer(tk.almacen_ns))
      .send({ tipo: 'REAPERTURA_CAJA', id_referencia: idCaja, motivo: 'Etiqueta dañada' });
    await request(app).patch(`/api/autorizaciones/${sol.body.solicitud.id}/resolver`).set('Authorization', bearer(tk.sup_almacen_ns))
      .send({ estado: 'APROBADA', comentario_resolucion: 'Procede' });
    const reabierta = await request(app).post(`/api/cajas/${idCaja}/retirar-unidad`).set('Authorization', bearer(tk.sup_almacen_ns))
      .send({ id_unidad: idUnidad, motivo: 'Unidad con etiqueta dañada' });
    // Caja abierta que nunca pasó por una reapertura
    const nueva = await request(app).post('/api/cajas').set('Authorization', bearer(tk.almacen_ns)).send({ id_cliente: 1, id_modelo: 3, id_color: 1 });
    const sinReapertura = await request(app).post(`/api/cajas/${nueva.body.data.id}/retirar-unidad`).set('Authorization', bearer(tk.sup_almacen_ns))
      .send({ id_unidad: idUnidad, motivo: 'Sin reapertura previa' });
    expect(cerrada.status).toBe(409);
    expect(reabierta.status).toBe(200);
    expect(sinReapertura.status).toBe(409);
  });

  it('RN-14: la bitácora ya no se escribe por API', async () => {
    const r = await request(app).post('/api/bitacora').set('Authorization', bearer(tk.admin_ns)).send({ modulo: 'X', accion: 'Intento' });
    expect(r.status).toBe(404);
  });

  it('RN-14: lecturas protegidas por permiso', async () => {
    const get = (url: string, quien: string) => request(app).get(url).set('Authorization', bearer(tk[quien]));
    const r = {
      usuariosOperador: (await get('/api/usuarios', 'operador_ns')).status,
      usuariosAdmin: (await get('/api/usuarios', 'admin_ns')).status,
      bitacoraOperador: (await get('/api/bitacora', 'operador_ns')).status,
      bitacoraGerente: (await get('/api/bitacora', 'gerente_prod_ns')).status,
      reporteOperador: (await get('/api/reportes/distribucion-calidad', 'operador_ns')).status,
      reporteGerentePlanta: (await get('/api/reportes/distribucion-calidad', 'gerente_planta_ns')).status,
      autorizacionesOperador: (await get('/api/autorizaciones', 'operador_ns')).status,
      autorizacionesAlmacen: (await get('/api/autorizaciones', 'almacen_ns')).status,
      objetivosOperador: (await get('/api/objetivos', 'operador_ns')).status,
      parametrosLider: (await get('/api/parametros', 'lider_ns')).status,
    };
    expect(r).toEqual({
      usuariosOperador: 403, usuariosAdmin: 200,
      bitacoraOperador: 403, bitacoraGerente: 200,
      reporteOperador: 403, reporteGerentePlanta: 200,
      autorizacionesOperador: 403, autorizacionesAlmacen: 200,
      objetivosOperador: 200, parametrosLider: 403,
    });
  });
});
