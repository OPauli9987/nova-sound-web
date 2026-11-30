// RN-12 / RF-30: presentación legible de los valores de auditoría.
// La BD guarda "antes" y "después" como texto JSON (sin cambios); aquí solo se da formato para la pantalla.

const ETIQUETAS: Record<string, string> = {
  id_caja: 'Caja',
  id_unidad: 'Unidad',
  id_embarque: 'Embarque',
  id_orden: 'Orden',
  id_pedido: 'Pedido',
  id_cliente: 'Cliente',
  id_modelo: 'Modelo',
  id_color: 'Color',
  id_linea: 'Línea',
  id_linea_asignada: 'Línea asignada',
  id_turno: 'Turno',
  id_rol: 'Rol',
  id_transportista: 'Transportista',
  referencia_embarque: 'Referencia de embarque',
  numero_serie: 'Número de serie',
  folio: 'Folio',
  estado: 'Estado',
  cantidad: 'Cantidad',
  cantidad_objetivo: 'Objetivo',
  fecha: 'Fecha',
  fecha_compromiso: 'Fecha compromiso',
  fecha_programada: 'Fecha programada',
  observaciones: 'Observaciones',
  activo: 'Activo',
  cajas: 'Cajas',
  piezas_ensambladas: 'Ensambladas',
  piezas_probadas: 'Probadas',
  piezas_liberadas: 'Liberadas',
  piezas_empacadas: 'Empacadas',
  piezas_embarcadas: 'Embarcadas',
  piezas_scrap: 'Scrap',
  diferencia_balance: 'Diferencia',
  nombre_modelo: 'Modelo',
  capacidad_caja: 'Piezas por caja',
  nombre_color: 'Color',
  nombre_cliente: 'Cliente',
  tipo_cliente: 'Tipo de cliente',
  permite_mezcla_colores: 'Mezcla de colores',
  requiere_etiqueta: 'Requiere etiqueta',
  requisitos_empaque: 'Requisitos de empaque',
  categoria: 'Categoría',
  descripcion: 'Descripción',
  severidad: 'Severidad',
  nomina: 'Nómina',
  nombre_completo: 'Nombre',
  usuario_login: 'Usuario',
  valor: 'Valor',
};

/** Nombre legible de un campo: del diccionario o, si no está, "id_algo_mas" → "Algo mas". */
export function etiquetaCampo(campo: string) {
  if (ETIQUETAS[campo]) return ETIQUETAS[campo];
  const texto = campo.replace(/^id_/, '').replace(/_/g, ' ');
  return texto.charAt(0).toUpperCase() + texto.slice(1);
}

function formatoValor(v: unknown): string {
  if (v === null || v === undefined || v === '') return '—';
  if (typeof v === 'boolean') return v ? 'Sí' : 'No';
  if (Array.isArray(v)) return v.length ? v.map(formatoValor).join(', ') : 'ninguna';
  if (typeof v === 'object') {
    return Object.entries(v as Record<string, unknown>)
      .map(([k, x]) => `${etiquetaCampo(k)}: ${formatoValor(x)}`)
      .join(', ');
  }
  const texto = String(v);
  // Fechas ISO → "AAAA-MM-DD HH:MM" (o solo la fecha si no trae hora)
  if (/^\d{4}-\d{2}-\d{2}T/.test(texto)) return texto.substring(0, 10);
  return texto;
}

/** Intenta leer un valor de bitácora como objeto JSON; si no lo es, lo deja como texto. */
function leer(valor: unknown): Record<string, unknown> | string | null {
  if (valor === null || valor === undefined || valor === '') return null;
  if (typeof valor === 'object') return valor as Record<string, unknown>;
  const texto = String(valor);
  try {
    const v = JSON.parse(texto);
    return v && typeof v === 'object' && !Array.isArray(v) ? v : texto;
  } catch {
    return texto;
  }
}

const formatoObjeto = (o: Record<string, unknown>, campos: string[]) =>
  campos.length ? campos.map((k) => `${etiquetaCampo(k)}: ${formatoValor(o[k])}`).join(' · ') : '—';

/**
 * Texto legible del "antes" y el "después" de un registro de bitácora.
 * Si los dos son objetos, solo se muestran los campos que cambiaron.
 */
export function formatearCambio(antes: unknown, despues: unknown): { antes: string; despues: string } {
  const a = leer(antes);
  const d = leer(despues);
  if (a && d && typeof a === 'object' && typeof d === 'object') {
    const campos = Array.from(new Set([...Object.keys(a), ...Object.keys(d)])).filter(
      (k) => JSON.stringify(a[k]) !== JSON.stringify(d[k])
    );
    if (campos.length === 0) return { antes: 'Sin cambios', despues: 'Sin cambios' };
    return { antes: formatoObjeto(a, campos), despues: formatoObjeto(d, campos) };
  }
  const uno = (x: Record<string, unknown> | string | null) =>
    x === null ? '—' : typeof x === 'object' ? formatoObjeto(x, Object.keys(x)) : x;
  return { antes: uno(a), despues: uno(d) };
}
