import { REGISTROS_POR_PAGINA } from '../../utils/usePaginacion';

interface PaginacionProps {
  pagina: number;
  totalPaginas: number;
  total: number;
  desde: number;
  hasta: number;
  irA: (pagina: number) => void;
}

export default function Paginacion({ pagina, totalPaginas, total, desde, hasta, irA }: PaginacionProps) {
  if (total <= REGISTROS_POR_PAGINA) return null;
  const estiloBoton = (deshabilitado: boolean): React.CSSProperties => ({
    height: '32px',
    padding: '0 14px',
    fontSize: '0.78rem',
    fontWeight: 700,
    borderRadius: '6px',
    border: '1px solid var(--carbon-900, #1a1a1a)',
    background: deshabilitado ? 'transparent' : 'var(--carbon-900, #1a1a1a)',
    color: deshabilitado ? 'var(--text-muted, #888)' : '#fff',
    opacity: deshabilitado ? 0.5 : 1,
    cursor: deshabilitado ? 'not-allowed' : 'pointer',
  });
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: '0.75rem',
        flexWrap: 'wrap',
        padding: '0.65rem 1rem',
        borderTop: '1px solid var(--border-color, #e5e5e5)',
        fontSize: '0.78rem',
      }}
    >
      <span style={{ color: 'var(--text-muted)' }}>
        Mostrando {desde}-{hasta} de {total}
      </span>
      <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
        <button type="button" style={estiloBoton(pagina <= 1)} disabled={pagina <= 1} onClick={() => irA(pagina - 1)}>
          ← Anterior
        </button>
        <span style={{ fontFamily: 'var(--font-mono)', fontWeight: 700 }}>
          Página {pagina} de {totalPaginas}
        </span>
        <button type="button" style={estiloBoton(pagina >= totalPaginas)} disabled={pagina >= totalPaginas} onClick={() => irA(pagina + 1)}>
          Siguiente →
        </button>
      </div>
    </div>
  );
}
