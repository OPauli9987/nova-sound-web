import { useState } from 'react';

export const REGISTROS_POR_PAGINA = 10;

/**
 * Pagina una lista en bloques de 10. Al cambiar `claveFiltros` (búsqueda, estado, línea…)
 * vuelve a la primera página; si la lista se acorta, nunca queda en una página inexistente.
 */
export function usePaginacion<T>(items: T[], claveFiltros: string, porPagina = REGISTROS_POR_PAGINA) {
  const [estado, setEstado] = useState({ pagina: 1, clave: claveFiltros });
  const totalPaginas = Math.max(1, Math.ceil(items.length / porPagina));
  const solicitada = estado.clave === claveFiltros ? estado.pagina : 1;
  const pagina = Math.min(Math.max(1, solicitada), totalPaginas);
  const irA = (p: number) => setEstado({ pagina: Math.min(Math.max(1, p), totalPaginas), clave: claveFiltros });
  const visibles = items.slice((pagina - 1) * porPagina, pagina * porPagina);
  const desde = items.length === 0 ? 0 : (pagina - 1) * porPagina + 1;
  const hasta = Math.min(pagina * porPagina, items.length);
  return { visibles, pagina, totalPaginas, total: items.length, desde, hasta, irA };
}
