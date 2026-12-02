import { useEffect, useState } from 'react';
import { usePlanta } from '../../context/PlantaContext';
import { reportesApi, type DistribucionCalidad } from '../../services/apiClient';
import Paginacion from '../../components/common/Paginacion';
import { usePaginacion } from '../../utils/usePaginacion';

export default function Inicio() {
  const {
    sesion,
    ordenes,
    unidades,
    cierresTurno,
    cajas,
    modoMantenimiento,
    tienePermiso,
  } = usePlanta();

  // Las dos listas largas se muestran de 10 en 10
  const paginacionOrdenes = usePaginacion(ordenes, 'ordenes');
  const paginacionCierres = usePaginacion(cierresTurno, 'cierres');

  // RF-31: con permiso de reportes, las cifras de Calidad salen del backend (todas las unidades, no la muestra cargada)
  const puedeConsultar = tienePermiso('REPORTES_CONSULTAR');
  const [distribucion, setDistribucion] = useState<DistribucionCalidad | null>(null);
  useEffect(() => {
    if (!puedeConsultar) return;
    let vigente = true;
    reportesApi.distribucion({}).then((res) => {
      if (vigente && res.ok) setDistribucion(res.data);
    });
    return () => {
      vigente = false;
    };
  }, [puedeConsultar, unidades]);

  const totalUnidades = distribucion?.total_unidades ?? unidades.length;
  const aprobadas = distribucion?.aprobadas ?? unidades.filter((u) => u.id_estado_calidad === 1).length;
  const enRetencion = distribucion?.en_retencion ?? unidades.filter((u) => u.id_estado_calidad === 3).length;
  const cajasCerradas = cajas.filter((c) => c.estado === 'Cerrada').length;

  // Estado real de cada línea según su orden vigente (no según quién inició sesión en ella)
  const ESTADOS_VIGENTES = ['En Proceso', 'En Producción', 'Pausada', 'Asignada'];
  const ordenVigenteDeLinea = (idLinea: number) => {
    const delaLinea = ordenes.filter((o) => o.id_linea_asignada === idLinea && ESTADOS_VIGENTES.includes(o.estado));
    const enProduccion = (o: (typeof ordenes)[number]) => o.estado === 'En Proceso' || o.estado === 'En Producción';
    const pendientePorEnsamblar = (o: (typeof ordenes)[number]) => (o.piezas_ensambladas || 0) < o.cantidad;
    const masReciente = (lista: typeof ordenes) => [...lista].sort((x, y) => y.id - x.id)[0];
    // Prioridad: la que está ensamblando ahora → pausada → asignada que aún no inicia →
    // y solo si no hay nada más, la que ya terminó de ensamblar (sigue en pruebas, empaque, etc.)
    return (
      masReciente(delaLinea.filter((o) => enProduccion(o) && pendientePorEnsamblar(o))) ||
      masReciente(delaLinea.filter((o) => o.estado === 'Pausada')) ||
      masReciente(delaLinea.filter((o) => o.estado === 'Asignada')) ||
      masReciente(delaLinea)
    );
  };
  const estadoDeLinea = (o?: (typeof ordenes)[number]) => {
    if (!o) return { texto: 'LIBRE', clase: 'badge-dark' };
    if (o.estado === 'Pausada') return { texto: 'PAUSADA', clase: 'badge-warn' };
    if (o.estado === 'Asignada') return { texto: 'ASIGNADA', clase: 'badge-accent' };
    if ((o.piezas_ensambladas || 0) >= o.cantidad) return { texto: 'ENSAMBLE COMPLETO', clase: 'badge-ok' };
    return { texto: 'EN PRODUCCIÓN', clase: 'badge-ok' };
  };

  return (
    <div className="station-container">
      {/* HEADER INDUSTRIAL */}
      <div className="station-header">
        <div className="station-header-left">
          <div className="station-deco-sq">00</div>
          <div className="station-title-box">
            <span className="station-badge-code">Resumen General de Planta</span>
            <h1 className="station-title">Centro de Telemetría y Operaciones</h1>
            <span className="station-subtitle">
              Estado de piso de manufactura en tiempo real | Línea: {sesion.linea.nombre_linea} | Turno: {sesion.turno.nombre_turno}
            </span>
          </div>
        </div>
        <div className="station-header-right">
          <div style={{ textAlign: 'right', fontFamily: 'var(--font-mono)' }}>
            <span style={{ fontSize: '0.65rem', color: 'var(--carbon-900)', textTransform: 'uppercase' }}>
              ESTADO DEL SISTEMA:
            </span>
            <div style={{ fontSize: '1.2rem', fontWeight: 800, color: modoMantenimiento ? 'var(--danger)' : 'var(--ok)' }}>
              {modoMantenimiento ? 'En mantenimiento' : 'En operación'}
            </div>
          </div>
        </div>
      </div>

      <div className="station-body">
        {/* FILA DE INDICADORES PRINCIPALES */}
        <div className="kpi-row">
          <div className="kpi-card">
            <span className="kpi-label">TOTAL UNIDADES TRAZABLES</span>
            <span className="kpi-value">{totalUnidades}</span>
            <span className="kpi-delta" style={{ color: 'var(--ok)' }}>
              [Con número de serie]
            </span>
          </div>
          <div className="kpi-card">
            <span className="kpi-label">UNIDADES LIBERADAS CALIDAD</span>
            <span className="kpi-value" style={{ color: 'var(--ok)' }}>
              {aprobadas}
            </span>
            <span className="kpi-delta" style={{ color: 'var(--ok)' }}>
              [{Math.round((aprobadas / (totalUnidades || 1)) * 100)}% de rendimiento]
            </span>
          </div>
          <div className="kpi-card">
            <span className="kpi-label">EN RETENCIÓN TÉCNICA</span>
            <span className="kpi-value" style={{ color: 'var(--danger)' }}>
              {enRetencion}
            </span>
            <span className="kpi-delta" style={{ color: 'var(--danger)' }}>
              [Bloqueo activo]
            </span>
          </div>
          <div className="kpi-card">
            <span className="kpi-label">CAJAS LISTAS PARA EMBARQUE</span>
            <span className="kpi-value">{cajasCerradas}</span>
            <span className="kpi-delta" style={{ color: 'var(--carbon-900)' }}>
              [Selladas y verificadas]
            </span>
          </div>
        </div>

        {/* ESTADO DE LÍNEAS L1, L2, L3 */}
        <div className="panel">
          <div className="panel-header">
            <span className="panel-title">ESTADO TÁCTICO DE LÍNEAS DE PRODUCCIÓN</span>
            <span className="badge badge-accent">MONITOR DE PISO</span>
          </div>
          <div className="panel-body">
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '1.25rem' }}>
              {[1, 2, 3].map((num) => {
                const ordAsignada = ordenVigenteDeLinea(num);
                const esActiva = sesion.linea.id === num;
                const estadoLinea = estadoDeLinea(ordAsignada);
                return (
                  <div
                    key={num}
                    style={{
                      background: 'var(--bg-surface-elevated)',
                      border: `1px solid ${esActiva ? 'var(--accent)' : 'var(--border-default)'}`,
                      borderLeft: `5px solid ${esActiva ? 'var(--accent)' : 'var(--text-muted)'}`,
                      padding: '1.25rem',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '0.6rem',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <span style={{ fontFamily: 'var(--font-display)', fontWeight: 800, fontSize: '1.2rem', color: 'var(--text-main)' }}>
                        LÍNEA 0{num}
                        {esActiva && (
                          <span style={{ marginLeft: '0.6rem', fontSize: '0.65rem', fontFamily: 'var(--font-mono)', color: 'var(--text-muted)', fontWeight: 700 }}>
                            TU LÍNEA
                          </span>
                        )}
                      </span>
                      <span className={`badge ${estadoLinea.clase}`}>{estadoLinea.texto}</span>
                    </div>

                    <div style={{ fontSize: '0.8rem', color: 'var(--text-main)', lineHeight: 1.6 }}>
                      <div>
                        Orden activa:{' '}
                        <strong style={{ color: 'var(--carbon-900)' }}>
                          {ordAsignada ? ordAsignada.folio : 'Sin orden asignada'}
                        </strong>
                      </div>
                      <div>
                        Modelo: <strong>{ordAsignada?.modelo_nombre || '--'}</strong> ({ordAsignada?.color_nombre || '--'})
                      </div>
                      <div>
                        Cliente: <strong>{ordAsignada?.cliente_nombre || '--'}</strong>
                      </div>
                      <div>
                        Progreso:{' '}
                        <strong>
                          {ordAsignada ? `${ordAsignada.piezas_ensambladas || 0} / ${ordAsignada.cantidad} pzas` : '--'}
                        </strong>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* RESUMEN DE FLUJO Y CADENA DE CUSTODIA */}
        <div style={{ display: 'grid', gridTemplateColumns: '1.5fr 1fr', gap: '1.5rem' }}>
          {/* ÓRDENES EN CURSO */}
          <div className="panel">
            <div className="panel-header">
              <span className="panel-title">ÓRDENES EN PROCESO DE MANUFACTURA</span>
              <span className="badge badge-accent">ÓRDENES ACTIVAS</span>
            </div>
            <div className="panel-body" style={{ padding: 0 }}>
              <div className="table-container">
                <table className="tech-table">
                  <thead>
                    <tr>
                      <th>FOLIO</th>
                      <th>CLIENTE</th>
                      <th>MODELO // COLOR</th>
                      <th>CANTIDAD</th>
                      <th>LÍNEA</th>
                      <th>ESTADO</th>
                    </tr>
                  </thead>
                  <tbody>
                    {paginacionOrdenes.visibles.map((ord) => (
                      <tr key={ord.id}>
                        <td style={{ fontFamily: 'var(--font-mono)', fontWeight: 700, color: 'var(--carbon-900)' }}>
                          {ord.folio}
                        </td>
                        <td>{ord.cliente_nombre}</td>
                        <td>
                          {ord.modelo_nombre} ({ord.color_nombre})
                        </td>
                        <td style={{ fontFamily: 'var(--font-mono)' }}>{ord.cantidad}</td>
                        <td>{ord.id_linea_asignada ? `L${ord.id_linea_asignada}` : '--'}</td>
                        <td>
                          <span
                            className={`badge ${
                              ord.estado === 'En Producción'
                                ? 'badge-accent'
                                : ord.estado === 'Asignada'
                                ? 'badge-info'
                                : 'badge-dark'
                            }`}
                          >
                            {ord.estado}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <Paginacion {...paginacionOrdenes} />
            </div>
          </div>

          {/* ÚLTIMOS CIERRES DE TURNO */}
          <div className="panel">
            <div className="panel-header">
              <span className="panel-title">ÚLTIMOS CIERRES DE TURNO</span>
              <span className="badge badge-accent">AUTORIZACIONES</span>
            </div>
            <div className="panel-body">
              {cierresTurno.length === 0 ? (
                <div style={{ color: 'var(--text-muted)', fontSize: '0.8rem', textAlign: 'center', padding: '2rem 0' }}>
                  [SIN CIERRES CONSOLIDADOS PREVIOS]
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                  {paginacionCierres.visibles.map((c) => (
                    <div
                      key={c.id}
                      style={{
                        background: 'var(--bg-surface-elevated)',
                        borderLeft: '4px solid var(--ok)',
                        padding: '0.75rem 1rem',
                        fontSize: '0.8rem',
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.2rem' }}>
                        <strong style={{ color: 'var(--text-main)' }}>
                          Línea {c.linea_nombre} - Turno {c.turno_nombre}
                        </strong>
                        <span style={{ fontFamily: 'var(--font-mono)', color: 'var(--carbon-900)', fontWeight: 800 }}>
                          {c.cumplimiento_pct === null ? 'Sin objetivo' : `${c.cumplimiento_pct}%`}
                        </span>
                      </div>
                      <div style={{ color: 'var(--text-muted)', fontSize: '0.75rem' }}>
                        Líder: {c.lider_nombre} | Ensambladas: {c.piezas_ensambladas} | Liberadas: {c.piezas_aprobadas_calidad}
                      </div>
                    </div>
                  ))}
                </div>
              )}
              <Paginacion {...paginacionCierres} />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
