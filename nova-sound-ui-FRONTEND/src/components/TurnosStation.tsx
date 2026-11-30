import React, { useEffect, useState } from 'react';
import { usePlanta } from '../context/PlantaContext';
import { descargarArchivo, turnosApi, type MetricasTurno } from '../services/apiClient';
import { etiquetaCampo } from '../utils/formatoAuditoria';

// RF-08: cifras del cierre que el líder puede corregir
const CAMPOS_CORRECCION: Array<{ campo: string; etiqueta: string }> = [
  { campo: 'piezas_ensambladas', etiqueta: 'Ensambladas' },
  { campo: 'piezas_probadas', etiqueta: 'Probadas' },
  { campo: 'piezas_liberadas', etiqueta: 'Liberadas' },
  { campo: 'piezas_empacadas', etiqueta: 'Empacadas' },
  { campo: 'piezas_embarcadas', etiqueta: 'Embarcadas' },
  { campo: 'piezas_scrap', etiqueta: 'Scrap' },
];

export default function TurnosStation() {
  const {
    sesion,
    cierresTurno,
    consolidarCierreTurno,
    solicitarCorreccionCierre,
    solicitudesAutorizacion,
    resolverAutorizacion,
    conteosEnsamble,
    pruebasFuncionales,
    unidades,
    detallesCajas,
    embarques,
    tienePermiso,
  } = usePlanta();
  const puedeCerrarTurno = tienePermiso('TURNO_CERRAR');
  // RN-09 / RN-11: cada tipo lo autoriza solo su rol, y nadie resuelve su propia solicitud
  const puedeResolver = (sol: { tipo: string; id_usuario_solicita: number }) =>
    sol.id_usuario_solicita !== sesion.usuario.id &&
    (sol.tipo === 'CORRECCION_CIERRE_TURNO'
      ? tienePermiso('TURNO_AUTORIZAR_CORRECCION')
      : tienePermiso('EMPAQUE_AUTORIZAR_REAPERTURA'));

  const [observacionesCierre, setObservacionesCierre] = useState<string>('');
  const [modalCorreccion, setModalCorreccion] = useState<boolean>(false);
  const [cierreSeleccionadoId, setCierreSeleccionadoId] = useState<number>(cierresTurno[0]?.id || 1);
  const [motivoCorreccion, setMotivoCorreccion] = useState<string>('');
  const [valoresCorreccion, setValoresCorreccion] = useState<Record<string, string>>({});
  const [mensaje, setMensaje] = useState<{ tipo: 'ok' | 'err'; texto: string } | null>(null);

  // RF-06 / INC-A: métricas del turno activo calculadas en el backend (mismas reglas que el cierre);
  // se vuelven a pedir cuando cambia la operación cargada en pantalla
  const [metricas, setMetricas] = useState<MetricasTurno | null>(null);
  useEffect(() => {
    let vigente = true;
    turnosApi.getMetricas(new Date().toISOString().split('T')[0], sesion.turno.id, sesion.linea.id).then((res) => {
      if (vigente && res.ok) setMetricas(res.data);
    });
    return () => {
      vigente = false;
    };
  }, [sesion.turno.id, sesion.linea.id, conteosEnsamble, pruebasFuncionales, unidades, detallesCajas, embarques, cierresTurno]);

  const piezasEnsambladas = metricas?.piezas_ensambladas ?? 0;
  const piezasProbadas = metricas?.piezas_probadas ?? 0;
  const piezasLiberadas = metricas?.piezas_liberadas ?? 0;
  const piezasRetrabajo = metricas?.piezas_retrabajo ?? 0;
  const piezasRetencion = metricas?.piezas_retencion ?? 0;
  const piezasEmpacadas = metricas?.piezas_empacadas ?? 0;
  const piezasEmbarcadas = metricas?.piezas_embarcadas ?? 0;

  // INCIDENTE A: Balance y diferencias por etapa
  const diferenciaEnsamblePrueba = piezasEnsambladas - piezasProbadas;
  const diferenciaPruebaCalidad = piezasProbadas - piezasLiberadas;

  const handleConsolidar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!puedeCerrarTurno) {
      setMensaje({ tipo: 'err', texto: 'Su rol actual no tiene permiso para consolidar cierres de turno (RN-14).' });
      return;
    }
    const res = await consolidarCierreTurno(observacionesCierre);
    if (res.ok) {
      setMensaje({ tipo: 'ok', texto: `Cierre formal de turno consolidado exitosamente` });
      setObservacionesCierre('');
    } else {
      setMensaje({ tipo: 'err', texto: res.error || 'Error al consolidar cierre' });
    }
  };

  const handleSolicitarCorreccion = async () => {
    const valores: Record<string, number> = {};
    for (const { campo, etiqueta } of CAMPOS_CORRECCION) {
      const texto = (valoresCorreccion[campo] ?? '').trim();
      if (texto === '') continue;
      const n = Number(texto);
      if (!Number.isInteger(n) || n < 0) {
        setMensaje({ tipo: 'err', texto: `El valor corregido de ${etiqueta} debe ser un número entero mayor o igual a 0.` });
        return;
      }
      valores[campo] = n;
    }
    const res = await solicitarCorreccionCierre(cierreSeleccionadoId, motivoCorreccion, valores);
    if (res.ok) {
      setMensaje({ tipo: 'ok', texto: `Solicitud de corrección enviada a Gerencia de Producción` });
      setModalCorreccion(false);
      setMotivoCorreccion('');
      setValoresCorreccion({});
    } else {
      setMensaje({ tipo: 'err', texto: res.error || 'Error al enviar solicitud' });
    }
  };

  // RF-29 / INC-D: se descarga el CSV que genera el backend (objetivo y cumplimiento reales)
  const exportarCierresCsv = async () => {
    const res = await descargarArchivo('/turnos/cierres/exportar');
    if (!res.ok) {
      setMensaje({ tipo: 'err', texto: res.error || 'No se pudo exportar el reporte de cierres' });
      return;
    }
    const url = URL.createObjectURL(res.data);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Cierres_Turno_Nova_Sound_${new Date().toISOString().substring(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="station-container">
      {/* HEADER INDUSTRIAL */}
      <div className="station-header">
        <div className="station-header-left">
          <div className="station-deco-sq">07</div>
          <div className="station-title-box">
            <span className="station-badge-code">Módulo 07 · Cierre de Turno y Auditoría</span>
            <h1 className="station-title">Cierre Formal de Turno y Autorizaciones</h1>
            <span className="station-subtitle">
              Balance de discrepancias por etapa (Incidente A) y control de correcciones (Incidente D)
            </span>
          </div>
        </div>
        <div className="station-header-right">
          <button onClick={() => void exportarCierresCsv()} className="btn btn-carbon">
            EXPORTAR REPORTES CSV
          </button>
        </div>
      </div>

      <div className="station-body">
        {mensaje && (
          <div
            style={{
              padding: '0.75rem 1.25rem',
              background: mensaje.tipo === 'ok' ? 'var(--ok-bg)' : 'var(--danger-bg)',
              color: mensaje.tipo === 'ok' ? 'var(--ok)' : 'var(--danger)',
              border: `1px solid ${mensaje.tipo === 'ok' ? 'var(--ok-border)' : 'var(--danger-border)'}`,
              fontFamily: 'var(--font-mono)',
              fontSize: '0.8rem',
              fontWeight: 700,
            }}
          >
            [{mensaje.tipo === 'ok' ? 'ÉXITO' : 'ERROR'}] {mensaje.texto}
          </div>
        )}

        {/* MATRIZ DE BALANCE POR ETAPAS (PREVENCIÓN INCIDENTE A: 87 UNIDADES DESAPARECIDAS) */}
        <div className="panel" style={{ borderTop: '4px solid var(--accent)' }}>
          <div className="panel-header">
            <span className="panel-title">BALANCE DE FLUJO DE MATERIAL EN TURNO (INCIDENTE A PREVENCIÓN)</span>
            <span className="badge badge-accent">ETAPA POR ETAPA</span>
          </div>
          <div className="panel-body">
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: '1rem', textAlign: 'center' }}>
              <div style={{ background: 'var(--bg-surface-elevated)', padding: '1rem', border: '1px solid var(--border-default)' }}>
                <span className="kpi-label">1. ENSAMBLADAS</span>
                <div style={{ fontSize: '1.8rem', fontWeight: 800, color: 'var(--text-main)' }}>{piezasEnsambladas}</div>
                <div style={{ fontSize: '0.65rem', color: 'var(--text-muted)' }}>Piezas brutas</div>
              </div>

              <div style={{ background: 'var(--bg-surface-elevated)', padding: '1rem', border: '1px solid var(--border-default)' }}>
                <span className="kpi-label">2. PROBADAS</span>
                <div style={{ fontSize: '1.8rem', fontWeight: 800, color: 'var(--info)' }}>{piezasProbadas}</div>
                <div style={{ fontSize: '0.65rem', color: 'var(--warn)' }}>
                  Dif: -{diferenciaEnsamblePrueba} en buffer
                </div>
              </div>

              <div style={{ background: 'var(--bg-surface-elevated)', padding: '1rem', border: '1px solid var(--border-default)' }}>
                <span className="kpi-label">3. LIBERADAS CALIDAD</span>
                <div style={{ fontSize: '1.8rem', fontWeight: 800, color: 'var(--ok)' }}>{piezasLiberadas}</div>
                <div style={{ fontSize: '0.65rem', color: 'var(--text-muted)' }}>
                  Dif: -{diferenciaPruebaCalidad} ({piezasRetrabajo} retrabajo | {piezasRetencion} retención)
                </div>
              </div>

              <div style={{ background: 'var(--bg-surface-elevated)', padding: '1rem', border: '1px solid var(--border-default)' }}>
                <span className="kpi-label">4. EMPACADAS</span>
                <div style={{ fontSize: '1.8rem', fontWeight: 800, color: 'var(--text-main)' }}>{piezasEmpacadas}</div>
                <div style={{ fontSize: '0.65rem', color: 'var(--text-muted)' }}>En cajas selladas</div>
              </div>

              <div style={{ background: 'var(--bg-surface-elevated)', padding: '1rem', border: '1px solid var(--border-default)' }}>
                <span className="kpi-label">5. EMBARCADAS</span>
                <div style={{ fontSize: '1.8rem', fontWeight: 800, color: 'var(--carbon-900)' }}>{piezasEmbarcadas}</div>
                <div style={{ fontSize: '0.65rem', color: 'var(--ok)' }}>Despachadas en andén</div>
              </div>
            </div>
          </div>
        </div>

        {/* CONSOLIDACIÓN Y BANDEJA DE AUTORIZACIONES */}
        <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 1fr', gap: '1.5rem' }}>
          {/* CONSOLIDADOR DE CIERRE FORMAL */}
          <div className="panel">
            <div className="panel-header">
              <span className="panel-title">CONSOLIDAR CIERRE DEL TURNO ACTIVO (F-12, P-35)</span>
              <span className="badge badge-accent">LÍDER: {sesion.usuario.nombre_completo}</span>
            </div>
            <div className="panel-body">
              <form onSubmit={handleConsolidar} style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem', fontSize: '0.85rem' }}>
                  <div>
                    Línea Operativa: <strong>{sesion.linea.nombre_linea}</strong>
                  </div>
                  <div>
                    Turno: <strong>{sesion.turno.nombre_turno} ({sesion.turno.hora_inicio} - {sesion.turno.hora_fin})</strong>
                  </div>
                  <div>
                    Objetivo del turno: <strong>{metricas?.objetivo ?? 'sin objetivo cargado'}</strong>
                  </div>
                  <div>
                    Cumplimiento (liberadas ÷ objetivo):{' '}
                    <strong style={{ color: 'var(--carbon-900)' }}>{metricas?.cumplimiento_pct == null ? '—' : `${metricas.cumplimiento_pct}%`}</strong>
                  </div>
                  <div style={{ gridColumn: '1 / -1', fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                    Dónde está la diferencia (INC-A): reprobadas sin re-prueba {metricas?.piezas_reprobadas_pendientes ?? 0} · pendientes de Calidad{' '}
                    {metricas?.piezas_pendientes_calidad ?? 0} · retrabajo {piezasRetrabajo} · retención {piezasRetencion} · scrap {metricas?.piezas_scrap ?? 0} ·
                    liberadas sin empacar {metricas?.piezas_liberadas_sin_empacar ?? 0} · empacadas sin embarcar {metricas?.piezas_empacadas_sin_embarcar ?? 0}
                  </div>
                </div>

                <div className="form-group">
                  <label className="form-label">OBSERVACIONES O JUSTIFICACIÓN DEL CIERRE</label>
                  <textarea
                    rows={3}
                    placeholder="Comentarios de cierre, incidencias de mantenimiento o paros menores"
                    className="form-textarea"
                    value={observacionesCierre}
                    onChange={(e) => setObservacionesCierre(e.target.value)}
                  />
                </div>

                <button type="submit" disabled={!puedeCerrarTurno} className="btn btn-yellow" style={{ height: '3.2rem', fontSize: '0.95rem' }}>
                  CONSOLIDAR Y FIRMAR CIERRE FORMAL DEL TURNO
                </button>
              </form>
            </div>
          </div>

          {/* BANDEJA DE SOLICITUDES DE AUTORIZACIÓN (RN-09, RN-11, RN-14) */}
          <div className="panel">
            <div className="panel-header">
              <span className="panel-title">BANDEJA DE AUTORIZACIONES ({solicitudesAutorizacion.length})</span>
              <span className="badge badge-accent">SUPERVISIÓN</span>
            </div>
            <div className="panel-body">
              {solicitudesAutorizacion.length === 0 ? (
                <div style={{ textAlign: 'center', color: 'var(--text-muted)', padding: '2rem 0', fontSize: '0.85rem' }}>
                  [NO HAY SOLICITUDES PENDIENTES DE AUTORIZACIÓN]
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem', maxHeight: '320px', overflowY: 'auto' }}>
                  {solicitudesAutorizacion.map((sol) => (
                    <div
                      key={sol.id}
                      style={{
                        background: 'var(--bg-surface-elevated)',
                        border: '1px solid var(--border-default)',
                        borderLeft: `4px solid ${
                          sol.estado === 'PENDIENTE'
                            ? 'var(--accent)'
                            : sol.estado === 'APROBADA'
                            ? 'var(--ok)'
                            : 'var(--danger)'
                        }`,
                        padding: '0.75rem',
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.2rem' }}>
                        <span style={{ fontWeight: 700, fontSize: '0.8rem', color: 'var(--text-main)' }}>
                          [{sol.tipo}] {sol.descripcion_entidad}
                        </span>
                        <span
                          className={`badge ${
                            sol.estado === 'PENDIENTE'
                              ? 'badge-warn'
                              : sol.estado === 'APROBADA'
                              ? 'badge-ok'
                              : 'badge-danger'
                          }`}
                        >
                          {sol.estado}
                        </span>
                      </div>
                      <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginBottom: '0.4rem' }}>
                        Solicitó: <strong>{sol.usuario_solicita_nombre}</strong> | {sol.fecha_solicitud}
                      </div>
                      <div style={{ fontSize: '0.75rem', color: 'var(--text-main)', fontStyle: 'italic', marginBottom: '0.5rem' }}>
                        "{sol.motivo}"
                      </div>
                      {sol.valores_corregidos && (
                        <div style={{ fontSize: '0.72rem', fontFamily: 'var(--font-mono)', marginBottom: '0.5rem' }}>
                          Valores corregidos:{' '}
                          {Object.entries(sol.valores_corregidos)
                            .map(([campo, valor]) => `${CAMPOS_CORRECCION.find((c) => c.campo === campo)?.etiqueta ?? campo} = ${valor}`)
                            .join(' · ')}
                        </div>
                      )}

                      {/* RF-30: quién resolvió y qué cambió con la autorización */}
                      {sol.estado !== 'PENDIENTE' && (
                        <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', marginBottom: '0.5rem' }}>
                          Resolvió: <strong>{sol.usuario_autoriza_nombre ?? '—'}</strong> | {sol.fecha_resolucion ?? '—'}
                          {sol.comentarios_resolucion ? ` | "${sol.comentarios_resolucion}"` : ''}
                        </div>
                      )}
                      {sol.cambio_antes && sol.cambio_despues && (
                        <div style={{ fontSize: '0.72rem', fontFamily: 'var(--font-mono)', marginBottom: '0.5rem' }}>
                          Cambio aplicado:{' '}
                          {Object.keys(sol.cambio_despues)
                            .filter((k) => JSON.stringify(sol.cambio_antes?.[k]) !== JSON.stringify(sol.cambio_despues?.[k]))
                            .map((k) => `${etiquetaCampo(k)}: ${String(sol.cambio_antes?.[k] ?? '—')} → ${String(sol.cambio_despues?.[k] ?? '—')}`)
                            .join(' · ') || 'sin diferencias'}
                        </div>
                      )}
                      {sol.estado === 'PENDIENTE' && puedeResolver(sol) && (
                        <div style={{ display: 'flex', gap: '0.5rem' }}>
                          <button
                            type="button"
                            onClick={() => resolverAutorizacion(sol.id, 'APROBADA')}
                            className="btn btn-yellow"
                            style={{ height: '1.8rem', padding: '0 0.6rem', fontSize: '0.65rem' }}
                          >
                            AUTORIZAR
                          </button>
                          <button
                            type="button"
                            onClick={() => resolverAutorizacion(sol.id, 'RECHAZADA')}
                            className="btn btn-danger"
                            style={{ height: '1.8rem', padding: '0 0.6rem', fontSize: '0.65rem' }}
                          >
                            DENEGAR
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* TABLA DE HISTÓRICO DE CIERRES FORMALES */}
        <div className="panel">
          <div className="panel-header">
            <span className="panel-title">HISTÓRICO DE CIERRES FORMALES DE TURNO (RNF-08)</span>
            {puedeCerrarTurno && (
              <button onClick={() => setModalCorreccion(true)} className="btn btn-outline" style={{ height: '1.9rem', fontSize: '0.65rem' }}>
                SOLICITAR CORRECCIÓN DE CIERRE
              </button>
            )}
          </div>
          <div className="panel-body" style={{ padding: 0 }}>
            <div className="table-container">
              <table className="tech-table">
                <thead>
                  <tr>
                    <th>FECHA // TURNO</th>
                    <th>LÍNEA</th>
                    <th>LÍDER RESPONSABLE</th>
                    <th>ENSAMBLADAS</th>
                    <th>PROBADAS</th>
                    <th>LIBERADAS</th>
                    <th>EMPACADAS</th>
                    <th>EMBARCADAS</th>
                    <th>DIFERENCIA</th>
                    <th>DÓNDE ESTÁ LA DIFERENCIA (INC-A)</th>
                    <th>CUMPLIMIENTO</th>
                    <th>ESTADO</th>
                  </tr>
                </thead>
                <tbody>
                  {cierresTurno.map((c) => (
                    <tr key={c.id}>
                      <td style={{ fontFamily: 'var(--font-mono)' }}>
                        {c.fecha} ({c.turno_nombre})
                      </td>
                      <td style={{ fontWeight: 700 }}>{c.linea_nombre}</td>
                      <td>{c.lider_nombre}</td>
                      <td>{c.piezas_ensambladas}</td>
                      <td>{c.piezas_probadas}</td>
                      <td style={{ color: 'var(--ok)' }}>{c.piezas_aprobadas_calidad}</td>
                      <td>{c.piezas_empacadas}</td>
                      <td>{c.piezas_embarcadas}</td>
                      <td style={{ fontFamily: 'var(--font-mono)', color: c.diferencia_balance === 0 ? 'var(--ok)' : 'var(--warn)' }}>
                        {c.diferencia_balance} pzas
                      </td>
                      <td style={{ fontSize: '0.7rem', lineHeight: 1.4 }}>
                        Reprobadas sin re-prueba: {c.piezas_reprobadas_pendientes ?? 0}
                        <br />
                        Pendientes de Calidad: {c.piezas_pendientes_calidad ?? 0} · Retrabajo: {c.piezas_retrabajo} · Retención: {c.piezas_retencion} · Scrap: {c.piezas_scrap}
                        <br />
                        Liberadas sin empacar: {c.piezas_liberadas_sin_empacar ?? 0} · Empacadas sin embarcar: {c.piezas_empacadas_sin_embarcar ?? 0}
                      </td>
                      <td>
                        <span style={{ fontWeight: 800, color: 'var(--carbon-900)' }}>
                          {c.cumplimiento_pct === null ? 'Sin objetivo' : `${c.cumplimiento_pct}%`}
                        </span>
                      </td>
                      <td>
                        <span className="badge badge-ok">{c.estado}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>

      {/* MODAL SOLICITAR CORRECCIÓN */}
      {modalCorreccion && (
        <div className="modal-overlay">
          <div className="modal-content">
            <span className="station-title" style={{ fontSize: '1.2rem', marginBottom: '1rem', display: 'block' }}>
              SOLICITAR AJUSTE / CORRECCIÓN DE CIERRE (RN-11)
            </span>
            <div className="form-group" style={{ marginBottom: '1rem' }}>
              <label className="form-label">CIERRE A AJUSTAR</label>
              <select
                className="form-select"
                value={cierreSeleccionadoId}
                onChange={(e) => setCierreSeleccionadoId(Number(e.target.value))}
              >
                {cierresTurno.map((c) => (
                  <option key={c.id} value={c.id}>
                    Cierre #{c.id} - Línea {c.linea_nombre} ({c.fecha})
                  </option>
                ))}
              </select>
            </div>
            <div className="form-group" style={{ marginBottom: '1rem' }}>
              <label className="form-label">VALORES CORREGIDOS (DEJE VACÍO LO QUE NO CAMBIA)</label>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '0.5rem' }}>
                {CAMPOS_CORRECCION.map(({ campo, etiqueta }) => {
                  const actual = cierresTurno.find((c) => c.id === cierreSeleccionadoId);
                  const valorActual =
                    campo === 'piezas_liberadas'
                      ? actual?.piezas_aprobadas_calidad
                      : (actual as unknown as Record<string, number> | undefined)?.[campo];
                  return (
                    <label key={campo} style={{ fontSize: '0.7rem', display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
                      {etiqueta} (actual: {valorActual ?? '--'})
                      <input
                        type="number"
                        min={0}
                        step={1}
                        className="form-input"
                        value={valoresCorreccion[campo] ?? ''}
                        onChange={(e) => setValoresCorreccion((prev) => ({ ...prev, [campo]: e.target.value }))}
                      />
                    </label>
                  );
                })}
              </div>
            </div>
            <div className="form-group" style={{ marginBottom: '1rem' }}>
              <label className="form-label">MOTIVO DEL AJUSTE</label>
              <textarea
                rows={3}
                required
                placeholder="Explicación detallada de la discrepancia que requiere corrección autorizada"
                className="form-textarea"
                value={motivoCorreccion}
                onChange={(e) => setMotivoCorreccion(e.target.value)}
              />
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.75rem' }}>
              <button onClick={() => setModalCorreccion(false)} className="btn btn-outline">
                CANCELAR
              </button>
              <button onClick={handleSolicitarCorreccion} className="btn btn-yellow">
                ENVIAR APROBACIÓN GERENCIAL
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
