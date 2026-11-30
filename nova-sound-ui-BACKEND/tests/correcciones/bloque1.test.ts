// Bloque 1 · Sesión real e identidad (PLAN_CORRECCIONES.md)
// IDs: RNF-01b, RNF-01c, DOC-05, RNF-01a, RN-14, RF-04, RF-12, ROL-04, DOC-06, F-02
import { describe, it, expect, beforeAll } from 'vitest';
import request from 'supertest';
import { app } from '../../src/app.js';
import { crearEntorno, loginComo, bearer } from '../helpers/entorno.js';

describe('Bloque 1 · Sesión real e identidad', () => {
  let pg: Awaited<ReturnType<typeof crearEntorno>>['pg'];
  const ordenValida = { folio: 'ORD-B1-001', id_cliente: 1, id_modelo: 3, id_color: 1, cantidad: 20, fecha_compromiso: '2030-01-15', id_linea_asignada: 1 };

  beforeAll(async () => {
    ({ pg } = await crearEntorno());
  });

  it('RNF-01c / DOC-05: el login devuelve un token; contraseña incorrecta → 401', async () => {
    const ok = await request(app).post('/api/auth/login').send({ login: 'operador_ns', contrasena: '123456', id_linea: 1, id_turno: 1 });
    const mal = await request(app).post('/api/auth/login').send({ login: 'operador_ns', contrasena: 'incorrecta' });
    expect(ok.status).toBe(200);
    expect(typeof ok.body.token).toBe('string');
    expect(ok.body.usuario).toMatchObject({ usuario_login: 'operador_ns', id_rol: 1 });
    expect(mal.status).toBe(401);
  });

  it('RNF-01b / RN-14: escritura sin token → 401', async () => {
    const r = await request(app).post('/api/ordenes').send({ ...ordenValida, folio: 'ORD-SIN-TOKEN' });
    expect(r.status).toBe(401);
  });

  it('RNF-01b: token alterado → 401', async () => {
    const t = await loginComo('admin_ns');
    const alterado = (t ?? 'a.b.c').slice(0, -3) + 'xyz';
    const r = await request(app).post('/api/catalogos/colores').set('Authorization', bearer(alterado)).send({ nombre_color: 'Token alterado' });
    expect(r.status).toBe(401);
  });

  it('RNF-01b: x-user-id 9 sin token → 401', async () => {
    const r = await request(app).post('/api/catalogos/colores').set('x-user-id', '9').set('x-rol-id', '9').send({ nombre_color: 'Header falso' });
    expect(r.status).toBe(401);
  });

  it('RNF-01b: lecturas sin token → 401; /health y /auth/login siguen abiertos', async () => {
    expect((await request(app).get('/api/usuarios')).status).toBe(401);
    expect((await request(app).get('/api/health')).status).toBe(200);
  });

  it('RNF-01a: usuario desactivado con un token todavía vigente → 401', async () => {
    const admin = await loginComo('admin_ns');
    const alta = await request(app).post('/api/usuarios').set('Authorization', bearer(admin)).send({ nomina: 'NS-B1-001', nombre_completo: 'Almacén B1', usuario_login: 'alm_b1', contrasena: 'Clave-B1-2026', id_rol: 4 });
    const t = await loginComo('alm_b1', 1, 1, 'Clave-B1-2026');
    await request(app).patch(`/api/usuarios/${alta.body.id}/toggle-activo`).set('Authorization', bearer(admin)).send({});
    const r = await request(app).post('/api/cajas').set('Authorization', bearer(t)).send({ id_cliente: 1, id_modelo: 3, id_color: 1 });
    expect(t).toBeTruthy();
    expect(r.status).toBe(401);
  });

  it('RF-04 / F-02: ensamble con id_operador, línea y turno falsos en el cuerpo → se usan los de la sesión', async () => {
    const sub = await loginComo('subgerente_ns');
    const orden = await request(app).post('/api/ordenes').set('Authorization', bearer(sub)).send(ordenValida);
    const op = await loginComo('operador_ns', 1, 1);
    const r = await request(app)
      .post('/api/ensamble/conteo')
      .set('Authorization', bearer(op))
      .send({ id_orden: orden.body.data?.id, id_linea: 3, id_turno: 2, id_operador: 8, cantidad: 2 });
    const fila = (await pg.query<any>('SELECT id_operador, id_linea, id_turno FROM ensamble ORDER BY id DESC LIMIT 1')).rows[0];
    const idOperador = (await pg.query<any>("SELECT id FROM usuarios WHERE usuario_login = 'operador_ns'")).rows[0].id;
    expect(r.status).toBe(201);
    expect(fila).toEqual({ id_operador: idOperador, id_linea: 1, id_turno: 1 });
  });

  it('RF-12: dictamen sin id_usuario → el inspector registrado es quien tiene la sesión', async () => {
    const op = await loginComo('operador_ns', 1, 1);
    const idOrden = (await pg.query<any>("SELECT id FROM ordenes WHERE folio = 'ORD-B1-001'")).rows[0].id;
    const p = await request(app)
      .post('/api/pruebas/evaluar')
      .set('Authorization', bearer(op))
      .send({ id_orden: idOrden, id_linea: 1, id_turno: 1, id_operador: 1, valida_encendido: true, valida_audio: true, valida_carga: true, valida_bluetooth: true });
    const cal = await loginComo('calidad_ns');
    const d = await request(app).post('/api/unidades/calidad/dictamen').set('Authorization', bearer(cal)).send({ numero_serie: p.body.numero_serie, id_estado_calidad: 1 });
    const insp = (await pg.query<any>('SELECT id_inspector FROM inspecciones_calidad ORDER BY id DESC LIMIT 1')).rows[0];
    const idCal = (await pg.query<any>("SELECT id FROM usuarios WHERE usuario_login = 'calidad_ns'")).rows[0].id;
    expect(d.status).toBe(200);
    expect(insp.id_inspector).toBe(idCal);
  });

  it('ROL-04: almacén no puede autorizar diciendo en el cuerpo que es el supervisor', async () => {
    const alm = await loginComo('almacen_ns');
    const sol = await request(app).post('/api/autorizaciones/solicitar').set('Authorization', bearer(alm)).send({ tipo: 'REAPERTURA_CAJA', id_referencia: 1, motivo: 'Etiqueta dañada' });
    const r = await request(app)
      .patch(`/api/autorizaciones/${sol.body.solicitud?.id}/resolver`)
      .set('Authorization', bearer(alm))
      .send({ estado: 'RECHAZADA', id_usuario_autoriza: 5, comentario_resolucion: 'Me hago pasar por el supervisor' });
    expect(sol.status).toBe(201);
    expect(r.status).toBe(403);
  });

  it('DOC-06: nadie escribe en la bitácora a nombre de otro', async () => {
    // En B2 se eliminó POST /bitacora; la autoría se comprueba con una acción real que registra en bitácora
    const op = await loginComo('operador_ns', 1, 1);
    const idOrden = (await pg.query<any>("SELECT id FROM ordenes WHERE folio = 'ORD-B1-001'")).rows[0].id;
    const r = await request(app)
      .post('/api/ensamble/conteo')
      .set('Authorization', bearer(op))
      .send({ id_orden: idOrden, cantidad: 1, id_usuario: 8, id_operador: 8 });
    const fila = (await pg.query<any>("SELECT id_usuario FROM bitacora WHERE entidad = 'ensamble' AND id_registro_afectado = $1", [r.body.data?.id])).rows[0];
    const idOp = (await pg.query<any>("SELECT id FROM usuarios WHERE usuario_login = 'operador_ns'")).rows[0].id;
    expect(r.status).toBe(201);
    expect(fila?.id_usuario).toBe(idOp);
  });

  it('RNF-01c: crear usuario exige contraseña (≥ 8) y nunca devuelve el hash', async () => {
    const admin = await loginComo('admin_ns');
    const sinClave = await request(app).post('/api/usuarios').set('Authorization', bearer(admin)).send({ nomina: 'NS-B1-002', nombre_completo: 'Sin clave', usuario_login: 'sin_clave_b1', id_rol: 1 });
    const corta = await request(app).post('/api/usuarios').set('Authorization', bearer(admin)).send({ nomina: 'NS-B1-003', nombre_completo: 'Corta', usuario_login: 'corta_b1', contrasena: '123', id_rol: 1 });
    const ok = await request(app).post('/api/usuarios').set('Authorization', bearer(admin)).send({ nomina: 'NS-B1-004', nombre_completo: 'Con clave', usuario_login: 'con_clave_b1', contrasena: 'Clave-B1-2026', id_rol: 1 });
    const lista = await request(app).get('/api/usuarios').set('Authorization', bearer(admin));
    expect(sinClave.status).toBe(400);
    expect(corta.status).toBe(400);
    expect(ok.status).toBe(201);
    expect(ok.body).not.toHaveProperty('contrasena_hash');
    expect(JSON.stringify(lista.body)).not.toContain('contrasena_hash');
  });
});
