// ==============================================================================
// NOVA SOUND - CLIENTE HTTP CENTRALIZADO (SSOT API)
// Envía el token de sesión (Authorization: Bearer) emitido por POST /auth/login
// ==============================================================================

export const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:4000/api';

// D1: el modo demostración (datos ficticios, sin backend) solo existe si se activa a propósito
export const IS_STATIC_REMOTE_DEMO = import.meta.env.VITE_DEMO_MODE === 'true';

export type ApiRow = Record<string, unknown>;

export interface ApiActionResponse<T = ApiRow> {
  ok: boolean;
  mensaje?: string;
  data: T;
}

// RF-01: fila de la importación que no entró y su motivo
export interface FilaRechazada {
  fila: number;
  folio: string | null;
  motivo: string;
}

export type ApiResult<T> =
  | { ok: true; data: T }
  | { ok: false; status: number; error: string; detalle?: unknown };

let tokenSesion: string | null = null;
let alSesionInvalida: (() => void) | null = null;

export function setApiToken(token: string | null) {
  tokenSesion = token;
}

/** Se llama cuando el backend responde 401 (sesión vencida, inválida o cuenta desactivada). */
export function onSesionInvalida(fn: (() => void) | null) {
  alSesionInvalida = fn;
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit = {}
): Promise<ApiResult<T>> {
  if (IS_STATIC_REMOTE_DEMO) {
    return {
      ok: false,
      status: 0,
      error: 'Modo demo estático sin servidor API remoto.',
    };
  }

  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const url = `${API_URL}${normalizedPath}`;

  try {
    const response = await fetch(url, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        ...(tokenSesion ? { Authorization: `Bearer ${tokenSesion}` } : {}),
        ...(options.headers || {}),
      },
    });

    const contentType = response.headers.get('content-type') || '';
    const isJson = contentType.includes('application/json');
    const payload = isJson ? await response.json() : await response.text();

    if (response.status === 401 && normalizedPath !== '/auth/login') {
      alSesionInvalida?.();
    }

    if (!response.ok) {
      const errorMsg =
        (typeof payload === 'object' && payload !== null && (payload.error || payload.message)) ||
        (typeof payload === 'string' && payload) ||
        `Error HTTP ${response.status}`;
      // detalle: cuerpo completo del error (p. ej. el reporte por fila de la importación)
      return { ok: false, status: response.status, error: String(errorMsg), detalle: payload };
    }

    return { ok: true, data: payload as T };
  } catch {
    return {
      ok: false,
      status: 0,
      error: `No se pudo conectar con el servidor API (${API_URL}). Verifica que el backend esté encendido.`,
    };
  }
}

// RF-29: descarga un archivo generado por el backend (por ejemplo, el CSV del cierre de turno)
export async function descargarArchivo(path: string, metodo: 'GET' | 'POST' = 'GET'): Promise<ApiResult<Blob>> {
  if (IS_STATIC_REMOTE_DEMO) {
    return { ok: false, status: 0, error: 'Modo demo estático sin servidor API remoto.' };
  }
  try {
    const response = await fetch(`${API_URL}${path}`, {
      method: metodo,
      headers: tokenSesion ? { Authorization: `Bearer ${tokenSesion}` } : {},
    });
    if (response.status === 401) alSesionInvalida?.();
    if (!response.ok) {
      const cuerpo = await response.json().catch(() => null);
      return { ok: false, status: response.status, error: String(cuerpo?.error || `Error HTTP ${response.status}`) };
    }
    return { ok: true, data: await response.blob() };
  } catch {
    return {
      ok: false,
      status: 0,
      error: `No se pudo conectar con el servidor API (${API_URL}). Verifica que el backend esté encendido.`,
    };
  }
}

// ==============================================================================
// ENDPOINTS DE FASE 1: AUTH, HEALTH Y CATÁLOGOS
// ==============================================================================

export interface LoginResponse {
  ok: boolean;
  token: string;
  expira_en: string;
  sesion: { id_linea: number | null; id_turno: number | null };
  usuario: {
    id: number;
    nomina: string;
    nombre_completo: string;
    usuario_login: string;
    id_rol: number;
    nombre_rol?: string;
    activo: boolean;
    permisos: string[];
  };
}

export interface HealthResponse {
  status: 'ONLINE' | 'MANTENIMIENTO';
  modo_mantenimiento: boolean;
  mensaje_mantenimiento: string;
  sistema: string;
  timestamp: string;
}

export const authApi = {
  login: (login: string, contrasena: string, idLinea: number, idTurno: number) =>
    apiRequest<LoginResponse>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ login, contrasena, id_linea: idLinea, id_turno: idTurno }),
    }),
};

export const healthApi = {
  getStatus: () => apiRequest<HealthResponse>('/health'),
};

export const catalogosApi = {
  getLineas: () => apiRequest<ApiRow[]>('/catalogos/lineas'),
  getTurnos: () => apiRequest<ApiRow[]>('/catalogos/turnos'),
  getModelos: () => apiRequest<ApiRow[]>('/catalogos/modelos'),
  getColores: () => apiRequest<ApiRow[]>('/catalogos/colores'),
  getDefectos: () => apiRequest<ApiRow[]>('/catalogos/defectos'),
  getEstadosCalidad: () => apiRequest<ApiRow[]>('/catalogos/estados-calidad'),
  getClientes: () => apiRequest<ApiRow[]>('/catalogos/clientes'),
  getTransportistas: () => apiRequest<ApiRow[]>('/catalogos/transportistas'),
};

// ==============================================================================
// ENDPOINTS DE FASE 2: ÓRDENES, ENSAMBLE, PRUEBAS Y CALIDAD
// ==============================================================================

export const ordenesApi = {
  getAll: (idLinea?: number) =>
    apiRequest<ApiRow[]>(idLinea ? `/ordenes?id_linea=${idLinea}` : '/ordenes'),
  create: (payload: {
    folio: string;
    id_cliente: number;
    id_modelo: number;
    id_color: number;
    cantidad: number;
    fecha_compromiso: string;
    id_usuario_registro?: number;
    id_linea_asignada?: number | null;
  }) =>
    apiRequest<ApiActionResponse>('/ordenes', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  update: (
    idOrden: number,
    payload: {
      folio?: string;
      id_cliente?: number;
      id_modelo?: number;
      id_color?: number;
      cantidad?: number;
      fecha_compromiso?: string;
      id_linea_asignada?: number | null;
      estado?: string;
      id_usuario?: number;
      motivo?: string; // RN-12: obligatorio en toda edición o cancelación
    }
  ) =>
    apiRequest<ApiActionResponse>(`/ordenes/${idOrden}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  importar: (payload: { csv?: string; ordenes?: ApiRow[]; id_usuario?: number }) =>
    apiRequest<{
      ok: boolean;
      mensaje?: string;
      total_importadas: number;
      importadas: ApiRow[];
      rechazadas: FilaRechazada[];
    }>('/ordenes/importar', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  asignarLinea: (idOrden: number, idLinea: number, idUsuario?: number, motivo?: string) =>
    apiRequest<{ ok: boolean; data: ApiRow }>(`/ordenes/${idOrden}/asignar-linea`, {
      method: 'PATCH',
      body: JSON.stringify({ id_linea: idLinea, id_usuario: idUsuario, motivo }),
    }),
};

export const ensambleApi = {
  getRecientes: (idLinea?: number) =>
    apiRequest<ApiRow[]>(idLinea ? `/ensamble/recientes?id_linea=${idLinea}` : '/ensamble/recientes'),
  getDefectos: (idLinea?: number) =>
    apiRequest<ApiRow[]>(idLinea ? `/ensamble/defectos?id_linea=${idLinea}` : '/ensamble/defectos'),
  registrarConteo: (payload: {
    id_orden: number;
    id_linea: number;
    id_turno: number;
    id_operador: number;
    cantidad: number;
  }) =>
    apiRequest<ApiActionResponse>('/ensamble/conteo', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  // DOC-10: basta la orden; el backend liga el defecto a su último conteo
  registrarDefecto: (payload: {
    id_orden: number;
    id_ensamble?: number;
    id_defecto: number;
    cantidad?: number;
    motivo: string;
    id_usuario?: number;
  }) =>
    apiRequest<ApiActionResponse>('/ensamble/defecto', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
};

export const pruebasApi = {
  getRecientes: (limit = 50) => apiRequest<ApiRow[]>(`/pruebas/recientes?limit=${limit}`),
  evaluar: (payload: {
    id_orden: number;
    id_linea: number;
    id_turno: number;
    id_operador: number;
    valida_encendido: boolean;
    valida_audio: boolean;
    valida_carga: boolean;
    valida_bluetooth: boolean;
    id_defecto?: number;
    descripcion_defecto?: string;
    id_prueba_origen?: number;
  }) =>
    apiRequest<{ aprobado: boolean; numero_serie?: string | null; data?: ApiRow; unidad?: ApiRow; mensaje?: string }>(
      '/pruebas/evaluar',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),
  // CASO-02: reprobadas de la orden que esperan re-prueba
  pendientes: (idOrden: number) =>
    apiRequest<Array<{ id: number; fecha_hora: string; defecto: string | null }>>(`/pruebas/pendientes?id_orden=${idOrden}`),
};

export const unidadesApi = {
  getRecientes: (limit = 100) => apiRequest<ApiRow[]>(`/unidades/recientes?limit=${limit}`),
  getInspecciones: (limit = 100) => apiRequest<ApiRow[]>(`/unidades/inspecciones?limit=${limit}`),
  getHistorial: (limit = 100) => apiRequest<ApiRow[]>(`/unidades/historial?limit=${limit}`),
  getTrazabilidad: (numeroSerie: string) =>
    apiRequest<ApiRow>(`/unidades/trazabilidad/${encodeURIComponent(numeroSerie)}`),
  dictaminar: (payload: {
    numero_serie: string;
    id_estado_calidad: number;
    id_usuario?: number;
    id_defectos?: number[];
    comentarios?: string;
    motivo?: string;
  }) =>
    apiRequest<ApiActionResponse>('/unidades/calidad/dictamen', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
};

// ==============================================================================
// ENDPOINTS DE FASE 3: EMPAQUE, EMBARQUES, CIERRES, AUTORIZACIONES Y ADMIN
// ==============================================================================

export const cajasApi = {
  getAll: () => apiRequest<ApiRow[]>('/cajas'),
  getById: (id: number) => apiRequest<ApiRow>(`/cajas/${id}`),
  create: (payload: {
    id_cliente: number;
    id_modelo: number;
    id_color?: number | null;
    codigo_caja?: string;
    id_usuario_creador?: number;
  }) =>
    apiRequest<ApiActionResponse>('/cajas', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  empacarPorSerie: (payload: { id_caja: number; numero_serie: string; id_usuario?: number }) =>
    apiRequest<ApiActionResponse>('/cajas/empacar-serie', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  cerrar: (idCaja: number, idUsuario?: number) =>
    apiRequest<ApiActionResponse>(`/cajas/${idCaja}/cerrar`, {
      method: 'PATCH',
      body: JSON.stringify({ id_usuario: idUsuario }),
    }),
  retirarUnidad: (idCaja: number, payload: { id_unidad: number; id_usuario?: number; motivo: string }) =>
    apiRequest<ApiActionResponse>(`/cajas/${idCaja}/retirar-unidad`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
};

export const embarquesApi = {
  getAll: () => apiRequest<ApiRow[]>('/embarques'),
  create: (payload: {
    id_pedido: string;
    id_cliente: number;
    id_transportista: number;
    nombre_chofer: string;
    placas_unidad: string;
    fecha_programada: string;
    observaciones?: string;
    id_usuario_creo?: number;
  }) =>
    apiRequest<ApiRow>('/embarques', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  asignarCaja: (payload: { id_embarque: number; id_caja: number; id_usuario?: number }) =>
    apiRequest<ApiActionResponse>('/embarques/asignar-caja', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  retirarCaja: (payload: { id_embarque: number; id_caja: number; id_usuario?: number; motivo?: string }) =>
    apiRequest<ApiActionResponse>('/embarques/retirar-caja', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  // Cancelación real del embarque (no despachado), con motivo
  cancelar: (idEmbarque: number, motivo: string) =>
    apiRequest<ApiActionResponse>(`/embarques/${idEmbarque}/cancelar`, {
      method: 'PATCH',
      body: JSON.stringify({ motivo }),
    }),
  // RF-22: transportista, fecha programada y observaciones (pedido y cliente quedan fijos)
  actualizar: (idEmbarque: number, cambios: { id_transportista?: number; fecha_programada?: string; observaciones?: string }) =>
    apiRequest<ApiActionResponse>(`/embarques/${idEmbarque}`, {
      method: 'PATCH',
      body: JSON.stringify(cambios),
    }),
  despachar: (idEmbarque: number, idUsuario?: number) =>
    apiRequest<ApiActionResponse>(`/embarques/${idEmbarque}/despachar`, {
      method: 'PATCH',
      body: JSON.stringify({ id_usuario: idUsuario }),
    }),
};

export const turnosApi = {
  getCierres: (limit = 20) => apiRequest<ApiRow[]>(`/turnos/cierres?limit=${limit}`),
  // RF-06 / INC-A: métricas del turno calculadas en el backend (mismas reglas que el cierre)
  getMetricas: (fecha: string, idTurno: number, idLinea: number) =>
    apiRequest<MetricasTurno>(`/turnos/metricas${aQuery({ fecha, id_turno: idTurno, id_linea: idLinea })}`),
  consolidarCierre: (payload: {
    fecha?: string;
    id_turno: number;
    id_linea: number;
    id_lider?: number;
    observaciones?: string;
  }) =>
    apiRequest<ApiRow>('/turnos/cierre', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
};

export const autorizacionesApi = {
  getAll: (estado?: string) =>
    apiRequest<ApiRow[]>(estado ? `/autorizaciones?estado=${encodeURIComponent(estado)}` : '/autorizaciones'),
  solicitar: (payload: {
    tipo: 'REAPERTURA_CAJA' | 'AJUSTE_CIERRE' | 'CORRECCION_CIERRE_TURNO';
    id_referencia: number;
    id_usuario_solicita?: number;
    motivo: string;
    valores_corregidos?: Record<string, number>;
  }) =>
    apiRequest<ApiRow>('/autorizaciones/solicitar', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  resolver: (
    idSolicitud: number,
    payload: { estado: 'APROBADA' | 'RECHAZADA'; id_usuario_autoriza?: number; comentario_resolucion?: string }
  ) =>
    apiRequest<ApiRow>(`/autorizaciones/${idSolicitud}/resolver`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
};

export const adminApi = {
  getParametros: () => apiRequest<ApiRow[]>('/parametros'),
  // RF-32: usuarios
  getUsuarios: () => apiRequest<ApiRow[]>('/usuarios'),
  crearUsuario: (payload: { nomina: string; nombre_completo: string; usuario_login: string; id_rol: number; contrasena: string }) =>
    apiRequest<ApiRow>('/usuarios', { method: 'POST', body: JSON.stringify(payload) }),
  actualizarUsuario: (
    id: number,
    payload: { nomina?: string; nombre_completo?: string; usuario_login?: string; id_rol?: number; contrasena?: string }
  ) => apiRequest<ApiRow>(`/usuarios/${id}`, { method: 'PATCH', body: JSON.stringify(payload) }),
  cambiarEstadoUsuario: (id: number) => apiRequest<ApiRow>(`/usuarios/${id}/toggle-activo`, { method: 'PATCH', body: '{}' }),
  // RF-32: catálogos (alta, edición y desactivación)
  getCatalogo: (tipo: TipoCatalogo) => apiRequest<ApiRow[]>(`/catalogos/${tipo}`),
  crearCatalogo: (tipo: TipoCatalogo, payload: Record<string, unknown>) =>
    apiRequest<ApiRow>(`/catalogos/${tipo}`, { method: 'POST', body: JSON.stringify(payload) }),
  actualizarCatalogo: (tipo: TipoCatalogo, id: number, payload: Record<string, unknown>) =>
    apiRequest<ApiRow>(`/catalogos/${tipo}/${id}`, { method: 'PATCH', body: JSON.stringify(payload) }),
  // Monitoreo de Sistema con datos reales
  getResumen: () => apiRequest<ResumenSistema>('/sistema/resumen'),
  // DOC-07: historial de respaldos (el respaldo se genera con descargarArchivo('/respaldos', 'POST'))
  getRespaldos: () => apiRequest<ApiRow[]>('/respaldos'),
  updateParametro: (id: number, valor: string | number | boolean) =>
    apiRequest<ApiRow>(`/parametros/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ valor }),
    }),
  // RF-30: bitácora con filtros y paginación
  getBitacora: (filtros: { fecha_desde?: string; fecha_hasta?: string; modulo?: string; texto?: string; pagina?: number; por_pagina?: number } = {}) =>
    apiRequest<{ total: number; pagina: number; por_pagina: number; modulos: string[]; filas: ApiRow[] }>(`/bitacora${aQuery({ ...filtros })}`),
};

// ==============================================================================
// B6 · REPORTES CON DATOS REALES (RF-24, RF-26, RF-27, RF-28, RF-15, RF-05)
// ==============================================================================

export type TipoCatalogo = 'modelos' | 'colores' | 'clientes' | 'defectos';

export interface FiltrosReporte {
  fecha_desde?: string;
  fecha_hasta?: string;
  id_linea?: number;
  id_turno?: number;
  id_modelo?: number;
  id_orden?: number;
}

export interface DistribucionCalidad {
  aprobadas: number;
  en_retrabajo: number;
  en_retencion: number;
  scrap: number;
  pendientes: number;
  total_unidades: number;
  porcentaje_rechazo: number;
}

export interface FilaProduccion {
  fecha: string;
  id_turno: number;
  nombre_turno: string;
  id_linea: number;
  nombre_linea: string;
  id_modelo: number;
  nombre_modelo: string;
  objetivo: number | null;
  ensambladas: number;
  probadas: number;
  liberadas: number;
  scrap: number;
  cumplimiento_pct: number | null;
}

export interface FilaProduccionOrden {
  id_orden: number;
  folio: string;
  nombre_modelo: string;
  id_linea: number | null;
  cantidad: number;
  ensambladas: number;
  probadas: number;
  liberadas: number;
}

export interface CajasPorCliente {
  id_cliente: number;
  nombre_cliente: string;
  cajas_en_preparacion: number;
  cajas_pendientes_embarque: number;
  cajas_en_embarque_programado: number;
  cajas_embarcadas: number;
  total_cajas: number;
}

export interface MetricasTurno {
  piezas_ensambladas: number;
  piezas_probadas: number;
  piezas_liberadas: number;
  piezas_empacadas: number;
  piezas_embarcadas: number;
  piezas_scrap: number;
  diferencia_balance: number;
  piezas_reprobadas_pendientes: number;
  piezas_retrabajo: number;
  piezas_retencion: number;
  piezas_pendientes_calidad: number;
  piezas_liberadas_sin_empacar: number;
  piezas_empacadas_sin_embarcar: number;
  objetivo: number | null;
  cumplimiento_pct: number | null;
}

/** Arma el query string omitiendo valores vacíos. */
export function aQuery(filtros: Record<string, unknown>) {
  const q = new URLSearchParams();
  Object.entries(filtros).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== '' && v !== 0) q.set(k, String(v));
  });
  const texto = q.toString();
  return texto ? `?${texto}` : '';
}

export const reportesApi = {
  distribucion: (f: FiltrosReporte) => apiRequest<DistribucionCalidad>(`/reportes/distribucion-calidad${aQuery({ ...f })}`),
  rechazoPorGrupo: (f: FiltrosReporte, agrupar: 'modelo' | 'linea' | 'turno') =>
    apiRequest<Array<DistribucionCalidad & { id_grupo: number; nombre_grupo: string }>>(
      `/reportes/distribucion-calidad${aQuery({ ...f, agrupar_por: agrupar })}`
    ),
  pareto: (f: FiltrosReporte, idEstadoResultado?: number) =>
    apiRequest<Array<{ id_defecto: number; categoria: string; descripcion: string; severidad: string; total_incidencias: number; porcentaje: number }>>(
      `/reportes/pareto-defectos${aQuery({ ...f, id_estado_resultado: idEstadoResultado })}`
    ),
  produccionVsObjetivo: (f: FiltrosReporte) =>
    apiRequest<{ filas: FilaProduccion[]; por_orden: FilaProduccionOrden[] }>(`/reportes/produccion-vs-objetivo${aQuery({ ...f })}`),
  cajasPorCliente: () => apiRequest<CajasPorCliente[]>('/reportes/cajas-por-cliente'),
  objetivos: (f: { fecha?: string; id_turno?: number; id_linea?: number; id_modelo?: number }) =>
    apiRequest<ApiRow[]>(`/objetivos${aQuery({ ...f })}`),
  guardarObjetivo: (payload: { fecha: string; id_turno: number; id_linea: number; id_modelo: number; cantidad_objetivo: number }) =>
    apiRequest<ApiRow>('/objetivos', { method: 'POST', body: JSON.stringify(payload) }),
  actualizarObjetivo: (id: number, payload: { cantidad_objetivo: number; motivo?: string }) =>
    apiRequest<ApiRow>(`/objetivos/${id}`, { method: 'PUT', body: JSON.stringify(payload) }),
  eliminarObjetivo: (id: number, motivo?: string) =>
    apiRequest<ApiRow>(`/objetivos/${id}${motivo ? `?motivo=${encodeURIComponent(motivo)}` : ''}`, { method: 'DELETE' }),
  rutaExportar: (f: FiltrosReporte) => `/reportes/exportar${aQuery({ ...f })}`,
};

// RNF-03: historial de operaciones de un embarque
export const embarquesHistorialApi = {
  get: (idEmbarque: number) => apiRequest<ApiRow[]>(`/embarques/${idEmbarque}/historial`),
};

// DOC-02: línea de tiempo de una orden
export const ordenesHistorialApi = {
  get: (idOrden: number) =>
    apiRequest<Array<{ id: number; fecha_hora: string; accion: string; estado_anterior: string | null; estado_nuevo: string | null; comentario: string | null; usuario_nombre: string }>>(
      `/ordenes/${idOrden}/historial`
    ),
};

export interface ResumenSistema {
  base_datos: string;
  usuarios_activos: number;
  usuarios_inactivos: number;
  movimientos_bitacora_hoy: number;
  autorizaciones_pendientes: number;
  ultimo_respaldo: { fecha_hora: string; exitoso: boolean; archivo_respaldo: string | null; usuario_login: string | null } | null;
  modo_mantenimiento: boolean;
  mensaje_mantenimiento: string;
  servidor_activo_desde: string;
}