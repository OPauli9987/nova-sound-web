import { useEffect, useState } from 'react';
import { usePlanta, CATALOGO_LINEAS, CATALOGO_MODELOS, CATALOGO_TURNOS, CATALOGO_ESTADOS_CALIDAD } from '../context/PlantaContext';
import {
  descargarArchivo,
  reportesApi,
  type DistribucionCalidad,
  type FilaProduccion,
  type FilaProduccionOrden,
  type FiltrosReporte,
} from '../services/apiClient';
import CajasPorClientePanel from './common/CajasPorClientePanel';

type Periodo = 'HOY' | 'SEMANA' | 'MES' | 'RANGO';
type Grupo = 'modelo' | 'linea' | 'turno';
type FilaRechazo = DistribucionCalidad & { id_grupo: number; nombre_grupo: string };
type FilaPareto = { id_defecto: number; categoria: string; descripcion: string; severidad: string; total_incidencias: number; porcentaje: number };

// Las fechas se calculan en UTC, igual que la BD (CURRENT_DATE)
const fechaUtc = (d: Date) => d.toISOString().split('T')[0];
const rangoDePeriodo = (p: Exclude<Periodo, 'RANGO'>) => {
  const hoy = new Date();
  if (p === 'HOY') return { desde: fechaUtc(hoy), hasta: fechaUtc(hoy) };
  if (p === 'SEMANA') return { desde: fechaUtc(new Date(hoy.getTime() - 6 * 86400000)), hasta: fechaUtc(hoy) };
  return { desde: `${fechaUtc(hoy).substring(0, 8)}01`, hasta: fechaUtc(hoy) };
};

const VACIA: DistribucionCalidad = { aprobadas: 0, en_retrabajo: 0, en_retencion: 0, scrap: 0, pendientes: 0, total_unidades: 0, porcentaje_rechazo: 0 };

// RF-26..28, RF-15, RF-31: reportes calculados en el backend con todas las unidades y filtros reales
export default function ReportesStation() {
  const { ordenes, cierresTurno, embarques } = usePlanta();

  const [periodo, setPeriodo] = useState<Periodo>('HOY');
  const [rango, setRango] = useState(rangoDePeriodo('HOY'));
  const [idLinea, setIdLinea] = useState<number>(0);
  const [idTurno, setIdTurno] = useState<number>(0);
  const [idModelo, setIdModelo] = useState<number>(0);
  const [idOrden, setIdOrden] = useState<number>(0);
  const [disposicion, setDisposicion] = useState<number>(0);
  const [grupo, setGrupo] = useState<Grupo>('modelo');

  const [distribucion, setDistribucion] = useState<DistribucionCalidad>(VACIA);
  const [rechazo, setRechazo] = useState<FilaRechazo[]>([]);
  const [pareto, setPareto] = useState<FilaPareto[]>([]);
  const [produccion, setProduccion] = useState<{ filas: FilaProduccion[]; por_orden: FilaProduccionOrden[] }>({ filas: [], por_orden: [] });
  const [error, setError] = useState<string | null>(null);

  const filtros: FiltrosReporte = {
    fecha_desde: rango.desde,
    fecha_hasta: rango.hasta,
    id_linea: idLinea || undefined,
    id_turno: idTurno || undefined,
    id_modelo: idModelo || undefined,
    id_orden: idOrden || undefined,
  };
  const claveFiltros = JSON.stringify(filtros);

  useEffect(() => {
    let vigente = true;
    const f = JSON.parse(claveFiltros) as FiltrosReporte;
    Promise.all([
      reportesApi.distribucion(f),
      reportesApi.rechazoPorGrupo(f, grupo),
      reportesApi.pareto(f, disposicion || undefined),
      reportesApi.produccionVsObjetivo(f),
    ]).then(([dist, rech, par, prod]) => {
      if (!vigente) return;
      const fallo = [dist, rech, par, prod].find((r) => !r.ok);
      setError(fallo && !fallo.ok ? fallo.error : null);
      setDistribucion(dist.ok ? dist.data : VACIA);
      setRechazo(rech.ok ? rech.data : []);
      setPareto(par.ok ? par.data : []);
      setProduccion(prod.ok ? prod.data : { filas: [], por_orden: [] });
    });
    return () => {
      vigente = false;
    };
  }, [claveFiltros, grupo, disposicion]);

  const elegirPeriodo = (p: Periodo) => {
    setPeriodo(p);
    if (p !== 'RANGO') setRango(rangoDePeriodo(p));
  };

  const exportarCsv = async () => {
    const res = await descargarArchivo(reportesApi.rutaExportar(filtros));
    if (!res.ok) {
      setError(res.error);
      return;
    }
    const url = URL.createObjectURL(res.data);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Reporte_Pareto_Nova_Sound_${rango.desde}_${rango.hasta}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const total = distribucion.total_unidades;
  const pct = (n: number) => (total > 0 ? Math.round((n / total) * 100) : 0);
  const totalObjetivo = produccion.filas.reduce((s, f) => s + (f.objetivo ?? 0), 0);
  const totalLiberadas = produccion.filas.reduce((s, f) => s + f.liberadas, 0);
  const cumplimientoGlobal = totalObjetivo > 0 ? ((totalLiberadas / totalObjetivo) * 100).toFixed(1) : null;

  const barras: Array<{ etiqueta: string; valor: number; color: string }> = [
    { etiqueta: '1. APROBADA (LIBERADA)', valor: distribucion.aprobadas, color: 'var(--ok)' },
    { etiqueta: '2. EN RETRABAJO', valor: distribucion.en_retrabajo, color: 'var(--warn)' },
    { etiqueta: '3. EN RETENCIÓN', valor: distribucion.en_retencion, color: 'var(--danger)' },
    { etiqueta: '4. SCRAP', valor: distribucion.scrap, color: 'var(--text-muted)' },
    { etiqueta: 'PENDIENTES DE CALIDAD', valor: distribucion.pendientes, color: 'var(--info)' },
  ];

  return (
    <div className="station-container">
      {/* HEADER INDUSTRIAL */}
      <div className="station-header">
        <div className="station-header-left">
          <div className="station-deco-sq">08</div>
          <div className="station-title-box">
            <span className="station-badge-code">Módulo 08 · Analítica y Rendimiento</span>
            <h1 className="station-title">Reportes, Pareto y Métricas Ejecutivas</h1>
            <span className="station-subtitle">
              Calculados en el servidor con todas las unidades del periodo ({rango.desde} a {rango.hasta})
            </span>
          </div>
        </div>
        <div className="station-header-right">
          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
            {(['HOY', 'SEMANA', 'MES', 'RANGO'] as const).map((p) => (
              <button
                key={p}
                onClick={() => elegirPeriodo(p)}
                className={`btn ${periodo === p ? 'btn-yellow' : 'btn-dark'}`}
                style={{ height: '2.2rem', padding: '0 0.8rem', fontSize: '0.7rem' }}
              >
                {p}
              </button>
            ))}
            <button onClick={() => void exportarCsv()} className="btn btn-carbon" style={{ height: '2.2rem' }}>
              EXPORTAR CSV
            </button>
          </div>
        </div>
      </div>

      <div className="station-body">
        {/* FILTROS (RF-15 / RF-26 / RF-28) */}
        <div className="panel">
          <div className="panel-body" style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', alignItems: 'end' }}>
            {periodo === 'RANGO' && (
              <>
                <label className="form-label">
                  DESDE
                  <input type="date" className="form-input" value={rango.desde} onChange={(e) => setRango((r) => ({ ...r, desde: e.target.value }))} />
                </label>
                <label className="form-label">
                  HASTA
                  <input type="date" className="form-input" value={rango.hasta} onChange={(e) => setRango((r) => ({ ...r, hasta: e.target.value }))} />
                </label>
              </>
            )}
            <label className="form-label">
              LÍNEA
              <select className="form-select" value={idLinea} onChange={(e) => setIdLinea(Number(e.target.value))}>
                <option value={0}>Todas</option>
                {CATALOGO_LINEAS.map((l) => (
                  <option key={l.id} value={l.id}>{l.nombre_linea}</option>
                ))}
              </select>
            </label>
            <label className="form-label">
              TURNO
              <select className="form-select" value={idTurno} onChange={(e) => setIdTurno(Number(e.target.value))}>
                <option value={0}>Todos</option>
                {CATALOGO_TURNOS.map((t) => (
                  <option key={t.id} value={t.id}>{t.nombre_turno}</option>
                ))}
              </select>
            </label>
            <label className="form-label">
              MODELO
              <select className="form-select" value={idModelo} onChange={(e) => setIdModelo(Number(e.target.value))}>
                <option value={0}>Todos</option>
                {CATALOGO_MODELOS.map((m) => (
                  <option key={m.id} value={m.id}>{m.nombre_modelo}</option>
                ))}
              </select>
            </label>
            <label className="form-label">
              ORDEN
              <select className="form-select" value={idOrden} onChange={(e) => setIdOrden(Number(e.target.value))}>
                <option value={0}>Todas</option>
                {ordenes.map((o) => (
                  <option key={o.id} value={o.id}>{o.folio}</option>
                ))}
              </select>
            </label>
          </div>
          {error && <div style={{ padding: '0 1rem 0.75rem', color: 'var(--danger)', fontSize: '0.8rem' }}>{error}</div>}
        </div>

        {/* KPIS EJECUTIVOS (RF-31) */}
        <div className="kpi-row">
          <div className="kpi-card">
            <span className="kpi-label">CUMPLIMIENTO VS OBJETIVO</span>
            <span className="kpi-value" style={{ color: 'var(--ok)' }}>{cumplimientoGlobal === null ? '—' : `${cumplimientoGlobal}%`}</span>
            <span className="kpi-delta">[{totalLiberadas} liberadas de {totalObjetivo || '—'} objetivo]</span>
          </div>
          <div className="kpi-card">
            <span className="kpi-label">UNIDADES EN EL PERIODO</span>
            <span className="kpi-value">{total}</span>
            <span className="kpi-delta" style={{ color: 'var(--danger)' }}>[{distribucion.porcentaje_rechazo}% de rechazo]</span>
          </div>
          <div className="kpi-card">
            <span className="kpi-label">CIERRES FORMALES</span>
            <span className="kpi-value">{cierresTurno.filter((c) => c.fecha >= rango.desde && c.fecha <= rango.hasta).length}</span>
            <span className="kpi-delta" style={{ color: 'var(--carbon-900)' }}>[Turnos consolidados en el periodo]</span>
          </div>
          <div className="kpi-card">
            <span className="kpi-label">EMBARQUES DESPACHADOS</span>
            <span className="kpi-value">
              {embarques.filter((e) => e.estado === 'Despachado' && (e.fecha_salida || '').substring(0, 10) >= rango.desde && (e.fecha_salida || '').substring(0, 10) <= rango.hasta).length}
            </span>
            <span className="kpi-delta" style={{ color: 'var(--ok)' }}>[Salidas en el periodo]</span>
          </div>
        </div>

        {/* PRODUCCIÓN REAL VS OBJETIVO (RF-26) */}
        <div className="panel">
          <div className="panel-header">
            <span className="panel-title">PRODUCCIÓN REAL VS OBJETIVO (RF-26)</span>
            <span className="badge badge-accent">CUMPLIMIENTO = LIBERADAS ÷ OBJETIVO</span>
          </div>
          <div className="panel-body" style={{ padding: 0 }}>
            <div className="table-container">
              <table className="tech-table">
                <thead>
                  <tr>
                    <th>FECHA</th>
                    <th>TURNO</th>
                    <th>LÍNEA</th>
                    <th>MODELO</th>
                    <th>OBJETIVO</th>
                    <th>ENSAMBLADAS</th>
                    <th>PROBADAS</th>
                    <th>LIBERADAS</th>
                    <th>SCRAP</th>
                    <th>CUMPLIMIENTO</th>
                  </tr>
                </thead>
                <tbody>
                  {produccion.filas.length === 0 && (
                    <tr>
                      <td colSpan={10} style={{ textAlign: 'center', color: 'var(--text-muted)' }}>Sin producción ni objetivos en el periodo</td>
                    </tr>
                  )}
                  {produccion.filas.map((f) => (
                    <tr key={`${f.fecha}-${f.id_turno}-${f.id_linea}-${f.id_modelo}`}>
                      <td style={{ fontFamily: 'var(--font-mono)' }}>{f.fecha}</td>
                      <td>{f.nombre_turno}</td>
                      <td>{f.nombre_linea}</td>
                      <td>{f.nombre_modelo}</td>
                      <td style={{ fontWeight: 800 }}>{f.objetivo ?? '—'}</td>
                      <td>{f.ensambladas}</td>
                      <td>{f.probadas}</td>
                      <td style={{ color: 'var(--ok)' }}>{f.liberadas}</td>
                      <td>{f.scrap}</td>
                      <td style={{ fontWeight: 800 }}>{f.cumplimiento_pct === null ? 'Sin objetivo' : `${f.cumplimiento_pct}%`}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div style={{ padding: '0.75rem 1rem', fontSize: '0.75rem', borderTop: '1px solid var(--border-default)' }}>
              <strong>Por orden:</strong>{' '}
              {produccion.por_orden.length === 0
                ? 'sin ensamble en el periodo'
                : produccion.por_orden.map((o) => `${o.folio} (${o.nombre_modelo}): ${o.ensambladas} ens. · ${o.probadas} prob. · ${o.liberadas} lib. de ${o.cantidad}`).join('  |  ')}
            </div>
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: '1.5rem' }}>
          {/* DISTRIBUCIÓN DE CALIDAD (RF-27) */}
          <div className="panel">
            <div className="panel-header">
              <span className="panel-title">DISTRIBUCIÓN DE CALIDAD (RF-27)</span>
              <span className="badge badge-accent">{total} UNIDADES</span>
            </div>
            <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
              {barras.map((b) => (
                <div key={b.etiqueta}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.3rem', fontSize: '0.8rem' }}>
                    <span style={{ fontWeight: 700, color: b.color }}>{b.etiqueta}</span>
                    <span style={{ fontFamily: 'var(--font-mono)' }}>
                      {b.valor} pzas ({pct(b.valor)}%)
                    </span>
                  </div>
                  <div style={{ height: '8px', background: 'var(--bg-surface-elevated)', border: '1px solid var(--border-default)' }}>
                    <div style={{ height: '100%', width: `${pct(b.valor)}%`, background: b.color }} />
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* RECHAZO POR GRUPO (RF-28) */}
          <div className="panel">
            <div className="panel-header">
              <span className="panel-title">PORCENTAJE DE RECHAZO (RF-28)</span>
              <div style={{ display: 'flex', gap: '0.3rem' }}>
                {(['modelo', 'linea', 'turno'] as const).map((g) => (
                  <button
                    key={g}
                    type="button"
                    onClick={() => setGrupo(g)}
                    className={`btn ${grupo === g ? 'btn-yellow' : 'btn-outline'}`}
                    style={{ height: '1.8rem', fontSize: '0.65rem', padding: '0 0.5rem' }}
                  >
                    POR {g.toUpperCase()}
                  </button>
                ))}
              </div>
            </div>
            <div className="panel-body" style={{ padding: 0 }}>
              <table className="tech-table">
                <thead>
                  <tr>
                    <th>{grupo.toUpperCase()}</th>
                    <th>UNIDADES</th>
                    <th>RETRABAJO</th>
                    <th>RETENCIÓN</th>
                    <th>SCRAP</th>
                    <th>% RECHAZO</th>
                  </tr>
                </thead>
                <tbody>
                  {rechazo.length === 0 && (
                    <tr>
                      <td colSpan={6} style={{ textAlign: 'center', color: 'var(--text-muted)' }}>Sin unidades en el periodo</td>
                    </tr>
                  )}
                  {rechazo.map((r) => (
                    <tr key={r.id_grupo}>
                      <td style={{ fontWeight: 700 }}>{r.nombre_grupo}</td>
                      <td>{r.total_unidades}</td>
                      <td>{r.en_retrabajo}</td>
                      <td>{r.en_retencion}</td>
                      <td>{r.scrap}</td>
                      <td style={{ fontWeight: 800, color: r.porcentaje_rechazo > 0 ? 'var(--danger)' : 'var(--ok)' }}>{r.porcentaje_rechazo}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        {/* PARETO DE DEFECTOS (RF-14 / RF-15 / RF-28) */}
        <div className="panel">
          <div className="panel-header">
            <span className="panel-title">TOP DE DEFECTOS (PARETO)</span>
            <label style={{ fontSize: '0.7rem', display: 'flex', gap: '0.4rem', alignItems: 'center' }}>
              DISPOSICIÓN FINAL
              <select className="form-select" style={{ height: '1.9rem', fontSize: '0.75rem' }} value={disposicion} onChange={(e) => setDisposicion(Number(e.target.value))}>
                <option value={0}>Todas (incluye ensamble y prueba)</option>
                {CATALOGO_ESTADOS_CALIDAD.map((e) => (
                  <option key={e.id} value={e.id}>{e.nombre_estado}</option>
                ))}
              </select>
            </label>
          </div>
          <div className="panel-body" style={{ padding: 0 }}>
            <table className="tech-table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>CATEGORÍA</th>
                  <th>DEFECTO</th>
                  <th>SEVERIDAD</th>
                  <th>INCIDENCIAS</th>
                  <th>%</th>
                </tr>
              </thead>
              <tbody>
                {pareto.length === 0 && (
                  <tr>
                    <td colSpan={6} style={{ textAlign: 'center', color: 'var(--text-muted)' }}>Sin defectos en el periodo</td>
                  </tr>
                )}
                {pareto.map((d, i) => (
                  <tr key={d.id_defecto}>
                    <td style={{ fontFamily: 'var(--font-mono)' }}>{i + 1}</td>
                    <td><span className="badge badge-info">{d.categoria}</span></td>
                    <td style={{ fontWeight: 600 }}>{d.descripcion}</td>
                    <td>{d.severidad}</td>
                    <td style={{ fontWeight: 800 }}>{d.total_incidencias}</td>
                    <td style={{ fontFamily: 'var(--font-mono)' }}>{d.porcentaje}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* CAJAS POR CLIENTE (RF-24) */}
        <CajasPorClientePanel />
      </div>
    </div>
  );
}
