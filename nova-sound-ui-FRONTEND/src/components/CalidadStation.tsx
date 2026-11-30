import React, { useState } from 'react';
import { usePlanta, CATALOGO_ESTADOS_CALIDAD, CATALOGO_DEFECTOS_OFICIALES } from '../context/PlantaContext';
import { EstadosCalidadEnum } from '../types/database';

export default function CalidadStation() {
  const { unidades, inspeccionesCalidad, dictaminarCalidad, sesion, abrirTrazabilidad, tienePermiso } = usePlanta();
  const puedeDictaminar = tienePermiso('CALIDAD_DICTAMINAR');

  const [numeroSerie, setNumeroSerie] = useState<string>(unidades[0]?.numero_serie || '');
  const [estadoResultadoId, setEstadoResultadoId] = useState<number>(EstadosCalidadEnum.APROBADA);
  // RF-12: un dictamen puede registrar varios defectos
  const [defectoIds, setDefectoIds] = useState<number[]>([]);
  const [comentarios, setComentarios] = useState<string>('');
  const [checkEncendido, setCheckEncendido] = useState<boolean>(true);
  const [checkAudio, setCheckAudio] = useState<boolean>(true);
  const [checkBateria, setCheckBateria] = useState<boolean>(true);
  const [checkBt, setCheckBt] = useState<boolean>(true);
  const [mensaje, setMensaje] = useState<{ tipo: 'ok' | 'err'; texto: string } | null>(null);

  const reiniciarFormulario = () => {
    setEstadoResultadoId(EstadosCalidadEnum.APROBADA);
    setDefectoIds([]);
    setComentarios('');
    setCheckEncendido(true);
    setCheckAudio(true);
    setCheckBateria(true);
    setCheckBt(true);
    setMensaje(null);
  };

  // Filtrado de unidad seleccionada
  const unidadActual = unidades.find((u) => u.numero_serie.toUpperCase() === numeroSerie.trim().toUpperCase());

  const handleDictaminar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!puedeDictaminar) {
      setMensaje({ tipo: 'err', texto: 'Su rol actual es de solo lectura en Calidad (RN-14).' });
      return;
    }
    if (!numeroSerie.trim()) {
      setMensaje({ tipo: 'err', texto: 'Ingrese un número de serie válido' });
      return;
    }
    const esAprobada = estadoResultadoId === EstadosCalidadEnum.APROBADA;
    if (!esAprobada && defectoIds.length === 0) {
      setMensaje({ tipo: 'err', texto: 'Seleccione al menos un defecto para este dictamen.' });
      return;
    }
    const res = await dictaminarCalidad(numeroSerie.trim(), estadoResultadoId, esAprobada ? undefined : defectoIds, comentarios);

    if (res.ok) {
      setMensaje({ tipo: 'ok', texto: `Dictamen registrado para unidad ${numeroSerie.trim()}` });
      setComentarios('');
      setDefectoIds([]);
    } else {
      setMensaje({ tipo: 'err', texto: res.error || 'Error al procesar dictamen' });
    }
  };

  const aprobadas = unidades.filter((u) => u.id_estado_calidad === EstadosCalidadEnum.APROBADA).length;
  const retrabajo = unidades.filter((u) => u.id_estado_calidad === EstadosCalidadEnum.EN_RETRABAJO).length;
  const retencion = unidades.filter((u) => u.id_estado_calidad === EstadosCalidadEnum.EN_RETENCION).length;
  const scrap = unidades.filter((u) => u.id_estado_calidad === EstadosCalidadEnum.SCRAP).length;

  return (
    <div className="station-container">
      {/* HEADER INDUSTRIAL */}
      <div className="station-header">
        <div className="station-header-left">
          <div className="station-deco-sq">04</div>
          <div className="station-title-box">
            <span className="station-badge-code">Módulo 04 · Control de Calidad</span>
            <h1 className="station-title">Inspección Visual y Disposición Técnica</h1>
            <span className="station-subtitle">
              Dictamen formal en 4 estados con severidad de defectos y trazabilidad 360°
            </span>
          </div>
        </div>
        <div className="station-header-right">
          <div style={{ textAlign: 'right', fontFamily: 'var(--font-mono)' }}>
            <span style={{ fontSize: '0.65rem', color: 'var(--carbon-900)', textTransform: 'uppercase' }}>
              INSPECTOR EN TURNO:
            </span>
            <div style={{ fontSize: '1.2rem', fontWeight: 700, color: 'var(--text-main)' }}>
              {sesion.usuario.nombre_completo}
            </div>
          </div>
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

        {/* INDICADORES CLAVE */}
        <div className="kpi-row">
          <div className="kpi-card">
            <span className="kpi-label">UNIDADES APROBADAS</span>
            <span className="kpi-value" style={{ color: 'var(--ok)' }}>
              {aprobadas}
            </span>
            <span className="kpi-delta" style={{ color: 'var(--ok)' }}>
              [Listas para empaque]
            </span>
          </div>
          <div className="kpi-card">
            <span className="kpi-label">EN RETRABAJO</span>
            <span className="kpi-value" style={{ color: 'var(--warn)' }}>
              {retrabajo}
            </span>
            <span className="kpi-delta" style={{ color: 'var(--warn)' }}>
              [Reingresan a inspección]
            </span>
          </div>
          <div className="kpi-card">
            <span className="kpi-label">EN RETENCIÓN</span>
            <span className="kpi-value" style={{ color: 'var(--danger)' }}>
              {retencion}
            </span>
            <span className="kpi-delta" style={{ color: 'var(--danger)' }}>
              [Bloquean empaque y embarque]
            </span>
          </div>
          <div className="kpi-card">
            <span className="kpi-label">SCRAP / RECHAZO</span>
            <span className="kpi-value" style={{ color: 'var(--text-muted)' }}>
              {scrap}
            </span>
            <span className="kpi-delta" style={{ color: 'var(--text-muted)' }}>
              [Destrucción formal]
            </span>
          </div>
        </div>

        {/* FRANJA PENDIENTES DE INSPECCIÓN (SPEC ORIGINAL PÁG. 4 ABAJO) */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '0.6rem',
            padding: '0.65rem 1rem',
            background: 'var(--bg-surface-elevated)',
            border: '1px solid var(--border-default)',
            flexWrap: 'wrap',
          }}
        >
          <span style={{ fontFamily: 'var(--font-mono)', fontSize: '0.75rem', fontWeight: 800 }}>
            PENDIENTES DE INSPECCIÓN ({unidades.length}):
          </span>
          {unidades.slice(0, 8).map((u) => (
            <button
              key={u.id}
              type="button"
              onClick={() => setNumeroSerie(u.numero_serie)}
              className={`btn ${numeroSerie === u.numero_serie ? 'btn-yellow' : 'btn-outline'}`}
              style={{ height: '1.8rem', padding: '0 0.6rem', fontSize: '0.7rem', fontFamily: 'var(--font-mono)' }}
            >
              {u.numero_serie}
            </button>
          ))}
        </div>

        {/* WORK AREA (FULL-WIDTH TERMINAL + HISTORIAL DEBAJO COMO EN SPEC ORIGINAL) */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
          {/* FORMULARIO DE DICTAMEN */}
          <div className="panel">
            <div className="panel-header">
              <span className="panel-title">TERMINAL DE DICTAMEN DE INSPECCIÓN (P-16, F-05, F-06)</span>
              <span className="badge badge-accent">ESTACIÓN DE INSPECCIÓN</span>
            </div>
            <div className="panel-body">
              <form onSubmit={handleDictaminar} style={{ display: 'flex', flexDirection: 'column', gap: '1.2rem' }}>
                <div className="form-group">
                  <label className="form-label">ESCANEAR / INGRESAR NÚMERO DE SERIE</label>
                  <div style={{ display: 'flex', gap: '0.5rem' }}>
                    <input
                      type="text"
                      required
                      placeholder="Ej. NS-2026-0001"
                      className="form-input"
                      style={{ flex: 1, fontSize: '1rem', fontWeight: 700 }}
                      value={numeroSerie}
                      onChange={(e) => setNumeroSerie(e.target.value.toUpperCase())}
                    />
                    <select
                      className="form-select"
                      style={{ width: '160px' }}
                      value={numeroSerie}
                      onChange={(e) => setNumeroSerie(e.target.value)}
                    >
                      <option value="">-- Rápidas --</option>
                      {unidades.map((u) => (
                        <option key={u.id} value={u.numero_serie}>
                          {u.numero_serie} ({u.estado_calidad_nombre})
                        </option>
                      ))}
                    </select>
                    {numeroSerie.trim() && (
                      <button
                        type="button"
                        onClick={() => abrirTrazabilidad(numeroSerie.trim())}
                        className="btn btn-outline"
                        style={{ padding: '0 0.75rem', fontSize: '0.75rem', whiteSpace: 'nowrap' }}
                        title="Abrir ficha en Trazabilidad 360°"
                      >
                        360°
                      </button>
                    )}
                  </div>
                </div>

                {/* TARJETA DE UNIDAD SELECCIONADA */}
                {unidadActual && (
                  <div style={{ background: 'var(--bg-surface-elevated)', padding: '0.8rem 1rem', border: '1px solid var(--border-default)', fontSize: '0.8rem' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.4rem' }}>
                      <span style={{ fontWeight: 700, color: 'var(--carbon-900)' }}>
                        {unidadActual.modelo} // {unidadActual.color}
                      </span>
                      <span
                        className={`badge ${
                          unidadActual.id_estado_calidad === 1
                            ? 'badge-ok'
                            : unidadActual.id_estado_calidad === 0 || unidadActual.id_estado_calidad === 2
                            ? 'badge-warn'
                            : 'badge-danger'
                        }`}
                      >
                        {unidadActual.estado_calidad_nombre || 'Pendiente de Calidad'}
                      </span>
                    </div>
                    <div style={{ color: 'var(--text-muted)', fontFamily: 'var(--font-mono)', fontSize: '0.75rem' }}>
                      Orden: #{unidadActual.id_orden} | Cliente: {unidadActual.cliente} | Línea: L{unidadActual.id_linea} | Turno: T{unidadActual.id_turno}
                    </div>
                  </div>
                )}

                {/* CHECKLIST DE PRUEBAS FÍSICAS (PRUEBA_FUNCIONAL) */}
                <div className="form-group">
                  <label className="form-label">CHECKLIST DE PRUEBAS FÍSICAS (PRUEBA_FUNCIONAL)</label>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.5rem' }}>
                    {[
                      { label: 'Valida Encendido Correcto', checked: checkEncendido, toggle: () => setCheckEncendido(!checkEncendido) },
                      { label: 'Valida Audio / Frecuencias', checked: checkAudio, toggle: () => setCheckAudio(!checkAudio) },
                      { label: 'Valida Carga de Batería', checked: checkBateria, toggle: () => setCheckBateria(!checkBateria) },
                      { label: 'Valida Conectividad Bluetooth', checked: checkBt, toggle: () => setCheckBt(!checkBt) },
                    ].map((chk) => (
                      <label
                        key={chk.label}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: '0.5rem',
                          padding: '0.55rem 0.75rem',
                          background: 'var(--bg-surface-elevated)',
                          border: '1px solid var(--border-default)',
                          fontSize: '0.8rem',
                          cursor: 'pointer',
                        }}
                      >
                        <input type="checkbox" checked={chk.checked} onChange={chk.toggle} />
                        <span>{chk.label}</span>
                      </label>
                    ))}
                  </div>
                </div>

                {/* SELECTOR DE ESTADOS OFICIALES */}
                <div className="form-group">
                  <label className="form-label">DISPOSICIÓN TÉCNICA (LOS 4 ESTADOS DEL CASO)</label>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '0.5rem' }}>
                    {CATALOGO_ESTADOS_CALIDAD.map((est) => (
                      <button
                        key={est.id}
                        type="button"
                        onClick={() => setEstadoResultadoId(est.id)}
                        className="btn"
                        style={{
                          height: '2.5rem',
                          fontSize: '0.75rem',
                          background:
                            estadoResultadoId === est.id
                              ? est.id === 1
                                ? 'var(--ok)'
                                : est.id === 2
                                ? 'var(--warn)'
                                : 'var(--danger)'
                              : 'var(--bg-surface-elevated)',
                          color: estadoResultadoId === est.id ? '#0a0b0d' : 'var(--text-main)',
                          borderColor: estadoResultadoId === est.id ? 'transparent' : 'var(--border-default)',
                        }}
                      >
                        {est.nombre_estado}
                      </button>
                    ))}
                  </div>
                </div>

                {/* DEFECTO SI NO ES APROBADA */}
                {estadoResultadoId !== EstadosCalidadEnum.APROBADA && (
                  <div className="form-group" style={{ background: 'rgba(239, 68, 68, 0.06)', padding: '0.8rem', border: '1px solid var(--border-default)' }}>
                    <label className="form-label">
                      DEFECTOS DETECTADOS (CATÁLOGO OFICIAL CON SEVERIDAD) · {defectoIds.length} seleccionado(s)
                    </label>
                    <div style={{ maxHeight: '12rem', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '0.3rem' }}>
                      {CATALOGO_DEFECTOS_OFICIALES.map((d) => (
                        <label key={d.id} style={{ display: 'flex', gap: '0.5rem', alignItems: 'flex-start', fontSize: '0.78rem', cursor: 'pointer' }}>
                          <input
                            type="checkbox"
                            checked={defectoIds.includes(d.id)}
                            onChange={(e) =>
                              setDefectoIds((prev) => (e.target.checked ? [...prev, d.id] : prev.filter((x) => x !== d.id)))
                            }
                          />
                          <span>
                            [{d.categoria.toUpperCase()}] {d.descripcion} ({d.severidad})
                          </span>
                        </label>
                      ))}
                    </div>
                  </div>
                )}

                <div className="form-group">
                  <label className="form-label">OBSERVACIONES TÉCNICAS / HALLAZGOS</label>
                  <textarea
                    rows={3}
                    placeholder="Detalles de la inspección o motivo de retención/retrabajo"
                    className="form-textarea"
                    value={comentarios}
                    onChange={(e) => setComentarios(e.target.value)}
                  />
                </div>

                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.75rem' }}>
                  <button
                    type="button"
                    onClick={reiniciarFormulario}
                    className="btn btn-outline"
                    style={{ height: '3rem', padding: '0 1.25rem' }}
                  >
                    REINICIAR FORMULARIO
                  </button>
                  <button type="submit" disabled={!puedeDictaminar} className="btn btn-yellow" style={{ height: '3rem', padding: '0 1.5rem', fontSize: '0.9rem' }}>
                    REGISTRAR DICTAMEN DE CALIDAD
                  </button>
                </div>
              </form>
            </div>
          </div>

          {/* HISTORIAL DE LA UNIDAD SELECCIONADA */}
          <div className="panel">
            <div className="panel-header">
              <span className="panel-title">TRAZABILIDAD DE DICTÁMENES ({numeroSerie || 'SELECCIONAR'})</span>
              <span className="badge badge-accent">HISTORIAL DE AUDITORÍA</span>
            </div>
            <div className="panel-body">
              {inspeccionesCalidad.filter((i) => i.numero_serie === numeroSerie).length === 0 ? (
                <div style={{ color: 'var(--text-muted)', fontSize: '0.8rem', textAlign: 'center', padding: '2rem 0' }}>
                  [SIN INSPECCIONES PREVIAS PARA ESTA SERIE]
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                  {inspeccionesCalidad
                    .filter((i) => i.numero_serie === numeroSerie)
                    .map((insp) => (
                      <div
                        key={insp.id}
                        style={{
                          background: 'var(--bg-surface-elevated)',
                          borderLeft: `4px solid ${
                            insp.id_estado_resultado === 1
                              ? 'var(--ok)'
                              : insp.id_estado_resultado === 2
                              ? 'var(--warn)'
                              : 'var(--danger)'
                          }`,
                          padding: '0.75rem 1rem',
                        }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.2rem' }}>
                          <span style={{ fontWeight: 700, fontSize: '0.85rem' }}>
                            {insp.estado_resultado_nombre}
                          </span>
                          <span style={{ fontFamily: 'var(--font-mono)', fontSize: '0.7rem', color: 'var(--text-muted)' }}>
                            {insp.fecha_inspeccion}
                          </span>
                        </div>
                        <div style={{ fontSize: '0.75rem', color: 'var(--text-main)' }}>
                          Inspector: {insp.inspector_nombre}
                        </div>
                        {insp.defecto_descripcion && (
                          <div style={{ fontSize: '0.75rem', color: 'var(--danger)', marginTop: '0.2rem' }}>
                            Falla: {insp.defecto_descripcion}
                          </div>
                        )}
                        {insp.comentarios && (
                          <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '0.2rem', fontStyle: 'italic' }}>
                            "{insp.comentarios}"
                          </div>
                        )}
                      </div>
                    ))}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* TABLA DE TODAS LAS INSPECCIONES RECIENTES */}
        <div className="panel">
          <div className="panel-header">
            <span className="panel-title">REGISTRO GENERAL DE INSPECCIONES EN PLANTA</span>
            <span className="badge badge-accent">DATOS DE CALIDAD</span>
          </div>
          <div className="panel-body" style={{ padding: 0 }}>
            <div className="table-container">
              <table className="tech-table">
                <thead>
                  <tr>
                    <th>HORA</th>
                    <th>NÚMERO DE SERIE</th>
                    <th>INSPECTOR</th>
                    <th>DICTAMEN RESULTADO</th>
                    <th>DEFECTO</th>
                    <th>COMENTARIOS</th>
                  </tr>
                </thead>
                <tbody>
                  {inspeccionesCalidad.map((i) => (
                    <tr key={i.id}>
                      <td style={{ fontFamily: 'var(--font-mono)' }}>{i.fecha_inspeccion}</td>
                      <td style={{ fontFamily: 'var(--font-mono)', fontWeight: 800, color: 'var(--carbon-900)' }}>
                        {i.numero_serie}
                      </td>
                      <td>{i.inspector_nombre}</td>
                      <td>
                        <span
                          className={`badge ${
                            i.id_estado_resultado === 1
                              ? 'badge-ok'
                              : i.id_estado_resultado === 2
                              ? 'badge-warn'
                              : 'badge-danger'
                          }`}
                        >
                          {i.estado_resultado_nombre}
                        </span>
                      </td>
                      <td>{i.defecto_descripcion || '--'}</td>
                      <td style={{ color: 'var(--text-muted)' }}>{i.comentarios || '--'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
