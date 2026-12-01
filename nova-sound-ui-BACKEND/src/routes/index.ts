import { Router } from 'express';
import { catalogosRouter } from './catalogos.routes.js';
import { unidadesRouter } from './unidades.routes.js';
import { EnsambleController } from '../controllers/ensamble.controller.js';
import { PruebasController } from '../controllers/pruebas.controller.js';
import { UsuariosController } from '../controllers/usuarios.controller.js';
import {
  CajasController,
  OrdenesController,
  EmbarquesController,
  TurnosController,
  AutorizacionesController,
  AdministracionController,
  ReportesController,
} from '../controllers/operaciones.controller.js';
import { requireAuth, requirePermission, requireAnyPermission } from '../middlewares/auth.middleware.js';
import { bloquearEnMantenimiento, estadoMantenimiento } from '../middlewares/mantenimiento.middleware.js';

// RN-14: lecturas de reportes, cierres y auditoría
const consultaReportes = requirePermission('REPORTES_CONSULTAR');
import { pool } from '../config/db.js';

export const apiRouter = Router();

// Healthcheck y aviso de mantenimiento (RNF-07)
apiRouter.get('/health', async (_req, res) => {
  try {
    const estado = await estadoMantenimiento();
    res.json({
      status: estado.activo ? 'MANTENIMIENTO' : 'EN LÍNEA',
      modo_mantenimiento: estado.activo,
      mensaje_mantenimiento: estado.activo ? estado.mensaje : 'Sistema operativo con normalidad',
      sistema: 'NOVA SOUND · Sistema de trazabilidad',
      timestamp: new Date().toISOString(),
    });
  } catch {
    res.json({
      status: 'EN LÍNEA',
      modo_mantenimiento: false,
      mensaje_mantenimiento: 'Sistema operativo con normalidad',
      sistema: 'NOVA SOUND · Sistema de trazabilidad',
      timestamp: new Date().toISOString(),
    });
  }
});

// Inicio de sesión: única ruta, junto con /health, que no exige sesión (RNF-01b / DOC-05)
apiRouter.post('/auth/login', UsuariosController.login);

// Todas las rutas siguientes exigen un token de sesión válido
apiRouter.use(requireAuth);
// RNF-07: en mantenimiento solo se permiten consultas (y al Administrador, para apagarlo)
apiRouter.use(bloquearEnMantenimiento);

// ==============================================================================
// 1. ENSAMBLE (F-03 / RF-04 / BD-06 / BD-10: Conteo de piezas sin serie)
// ==============================================================================
apiRouter.post('/ensamble/conteo', requirePermission('ENSAMBLE_REGISTRAR'), EnsambleController.registrarConteo);
apiRouter.get('/ensamble/recientes', EnsambleController.getRecientes);
apiRouter.get('/ensamble/defectos', EnsambleController.getDefectos);
// DOC-03: reporte de ensamble en CSV (Excel) con filtros
apiRouter.get('/ensamble/exportar', requireAnyPermission(['ENSAMBLE_REGISTRAR', 'REPORTES_CONSULTAR']), EnsambleController.exportarCsv);
apiRouter.post('/ensamble/defecto', requirePermission('ENSAMBLE_REGISTRAR'), EnsambleController.registrarDefecto);

// ==============================================================================
// 2. PRUEBA FUNCIONAL (F-04 / RN-04 / RF-09..11 / BD-03..05: Nacimiento de Serie)
// ==============================================================================
apiRouter.post('/pruebas/evaluar', requirePermission('PRUEBA_EVALUAR'), PruebasController.evaluar);
apiRouter.get('/pruebas/recientes', PruebasController.getRecientes);
apiRouter.get('/pruebas/pendientes', requirePermission('PRUEBA_EVALUAR'), PruebasController.getPendientes);

// ==============================================================================
// 3. CALIDAD Y UNIDADES (F-05, F-06, RN-13, RF-25: Trazabilidad 360°)
// ==============================================================================
apiRouter.use('/unidades', unidadesRouter);

// ==============================================================================
// 4. CAJAS Y EMPAQUE (F-08, F-09, RN-05 a RN-09, Incidente B)
// ==============================================================================
apiRouter.get('/cajas', CajasController.getAll);
apiRouter.get('/cajas/:id', CajasController.getById);
apiRouter.post('/cajas', requirePermission('EMPAQUE_OPERAR'), CajasController.create);
apiRouter.post('/cajas/empacar-serie', requirePermission('EMPAQUE_OPERAR'), CajasController.empacarPorSerie);
apiRouter.patch('/cajas/:id/cerrar', requirePermission('EMPAQUE_OPERAR'), CajasController.cerrar);
apiRouter.post('/cajas/:id/retirar-unidad', requirePermission('EMPAQUE_AUTORIZAR_REAPERTURA'), CajasController.retirarUnidad);

// ==============================================================================
// 5. ÓRDENES DE PRODUCCIÓN Y OBJETIVOS (F-01, F-02, RF-01..05, BD-11)
// ==============================================================================
apiRouter.get('/ordenes', OrdenesController.getAll);
apiRouter.post('/ordenes', requirePermission('ORDENES_GESTIONAR'), OrdenesController.create);
apiRouter.post('/ordenes/importar', requirePermission('ORDENES_GESTIONAR'), OrdenesController.importar);
apiRouter.get('/ordenes/:id/historial', requireAnyPermission(['ORDENES_GESTIONAR', 'REPORTES_CONSULTAR']), OrdenesController.getHistorial);
apiRouter.patch('/ordenes/:id', requirePermission('ORDENES_GESTIONAR'), OrdenesController.update);
apiRouter.put('/ordenes/:id', requirePermission('ORDENES_GESTIONAR'), OrdenesController.update);
apiRouter.patch('/ordenes/:id/asignar-linea', requirePermission('ORDENES_GESTIONAR'), OrdenesController.asignarLinea);
apiRouter.get('/objetivos', requireAnyPermission(['REPORTES_CONSULTAR', 'ENSAMBLE_REGISTRAR', 'ORDENES_GESTIONAR']), ReportesController.getObjetivos);
apiRouter.post('/objetivos', requirePermission('ORDENES_GESTIONAR'), ReportesController.upsertObjetivo);
apiRouter.put('/objetivos/:id', requirePermission('ORDENES_GESTIONAR'), ReportesController.actualizarObjetivo);
apiRouter.delete('/objetivos/:id', requirePermission('ORDENES_GESTIONAR'), ReportesController.eliminarObjetivo);

// ==============================================================================
// 6. EMBARQUES Y LOGÍSTICA (F-10, F-11, Incidente C, RNF-03)
// ==============================================================================
apiRouter.get('/embarques', EmbarquesController.getAll);
apiRouter.get('/embarques/:id/historial', EmbarquesController.getHistorial);
apiRouter.post('/embarques', requirePermission('EMBARQUE_OPERAR'), EmbarquesController.create);
apiRouter.post('/embarques/asignar-caja', requirePermission('EMBARQUE_OPERAR'), EmbarquesController.asignarCaja);
apiRouter.post('/embarques/retirar-caja', requirePermission('EMBARQUE_OPERAR'), EmbarquesController.retirarCaja);
apiRouter.patch('/embarques/:id/despachar', requirePermission('EMBARQUE_OPERAR'), EmbarquesController.despachar);
apiRouter.patch('/embarques/:id', requirePermission('EMBARQUE_OPERAR'), EmbarquesController.actualizar);
apiRouter.patch('/embarques/:id/cancelar', requirePermission('EMBARQUE_OPERAR'), EmbarquesController.cancelar);

// ==============================================================================
// 7. CIERRES DE TURNO Y REPORTES (F-12, RF-07, RF-08, RF-15, RF-24..33, INC-A, INC-D)
// ==============================================================================
apiRouter.get('/turnos/metricas', consultaReportes, TurnosController.getMetricas);
apiRouter.post('/turnos/cierre', requirePermission('TURNO_CERRAR'), TurnosController.consolidarCierre);
apiRouter.get('/turnos/cierres', consultaReportes, TurnosController.getAllCierres);
apiRouter.get('/turnos/cierres/exportar', consultaReportes, TurnosController.exportarCsv);
apiRouter.get('/turnos/cierres/:id/exportar', consultaReportes, TurnosController.exportarCsv);
apiRouter.patch('/turnos/cierres/:id/corregir', requirePermission('TURNO_AUTORIZAR_CORRECCION'), TurnosController.corregirCierre);
apiRouter.get('/reportes/conteo-etapas', consultaReportes, TurnosController.getMetricas);
apiRouter.get('/reportes/distribucion-calidad', consultaReportes, ReportesController.getDistribucionCalidad);
apiRouter.get('/reportes/pareto-defectos', consultaReportes, ReportesController.getParetoDefectos);
apiRouter.get('/reportes/produccion-vs-objetivo', consultaReportes, ReportesController.getProduccionVsObjetivo);
// RF-24: almacén y supervisor también consultan las cajas por cliente
apiRouter.get('/reportes/cajas-por-cliente', requireAnyPermission(['REPORTES_CONSULTAR', 'EMBARQUE_OPERAR']), ReportesController.getCajasPorCliente);
apiRouter.get('/reportes/exportar', consultaReportes, ReportesController.exportarReporteCsv);

// ==============================================================================
// 8. AUTORIZACIONES Y GOBERNANZA (BD-13, RN-09, RN-11, RN-14)
// ==============================================================================
apiRouter.get(
  '/autorizaciones',
  requireAnyPermission(['REPORTES_CONSULTAR', 'EMPAQUE_SOLICITAR_REAPERTURA', 'EMPAQUE_AUTORIZAR_REAPERTURA', 'TURNO_CERRAR', 'TURNO_AUTORIZAR_CORRECCION']),
  AutorizacionesController.getAll
);
// RN-09 / RN-11: el permiso depende del tipo de solicitud; se valida en el controlador
apiRouter.post('/autorizaciones/solicitar', AutorizacionesController.solicitar);
apiRouter.patch('/autorizaciones/:id/resolver', AutorizacionesController.resolver);

// ==============================================================================
// 9. CATÁLOGOS Y SEGURIDAD
// ==============================================================================
apiRouter.use('/catalogos', catalogosRouter);
apiRouter.get('/usuarios', requirePermission('SISTEMAS_ADMIN'), UsuariosController.getAll);
apiRouter.post('/usuarios', requirePermission('SISTEMAS_ADMIN'), UsuariosController.create);
apiRouter.patch('/usuarios/:id/toggle-activo', requirePermission('SISTEMAS_ADMIN'), UsuariosController.toggleActivo);
apiRouter.patch('/usuarios/:id', requirePermission('SISTEMAS_ADMIN'), UsuariosController.update);

// ==============================================================================
// 10. ADMINISTRACIÓN, PARÁMETROS Y BITÁCORA
// ==============================================================================
apiRouter.get('/parametros', requirePermission('SISTEMAS_ADMIN'), AdministracionController.getParametros);
apiRouter.patch('/parametros/:id', requirePermission('SISTEMAS_ADMIN'), AdministracionController.updateParametro);
// RN-12 / DOC-06: la bitácora la escribe solo el backend; ya no existe POST /bitacora
apiRouter.get('/bitacora', consultaReportes, AdministracionController.getBitacora);
apiRouter.get('/respaldos', requirePermission('SISTEMAS_ADMIN'), AdministracionController.getRespaldos);
// Monitoreo de Sistema con datos reales (antes la pantalla mostraba cifras de ejemplo)
apiRouter.get('/sistema/resumen', requirePermission('SISTEMAS_ADMIN'), AdministracionController.getResumen);
apiRouter.post('/respaldos', requirePermission('SISTEMAS_ADMIN'), AdministracionController.createRespaldo);