import React, { useEffect, useState, useRef } from 'react';
import { usePlanta, CATALOGO_DEFECTOS_OFICIALES, CATALOGO_TURNOS, CATALOGO_LINEAS } from '../context/PlantaContext';
import { aQuery, descargarArchivo, reportesApi } from '../services/apiClient';
import { utcTextoALocal } from '../utils/fechas';
import Paginacion from './common/Paginacion';
import { usePaginacion } from '../utils/usePaginacion';

// Fecha de la BD (UTC), la misma con la que se guardan los objetivos y el ensamble
const hoyUtc = () => new Date().toISOString().split('T')[0];

export default function EnsambleStation() {
  const {
    sesion,
    ordenes,
    conteosEnsamble,
    defectosEnsamble,
    registrarConteoEnsamble,
    registrarDefectoEnsamble,
    tienePermiso,
  } = usePlanta();
  const puedeOperar = tienePermiso('ENSAMBLE_REGISTRAR');

  // F-02: solo órdenes asignadas a la línea de la sesión que admiten producción.
  // Una orden que ya ensambló todas sus piezas no se ofrece aquí (el backend tampoco la admite);
  // sigue su camino en Pruebas, Empaque y Embarque.
  const ordenesLinea = ordenes.filter(
    (o) =>
      o.id_linea_asignada === sesion.linea.id &&
      o.estado !== 'Cancelada' &&
      o.estado !== 'Completada' &&
      (o.piezas_ensambladas || 0) < o.cantidad
  );
  const [ordenSeleccionadaId, setOrdenSeleccionadaId] = useState<number>(ordenesLinea[0]?.id || 0);
  const [cantidadPiezas, setCantidadPiezas] = useState<number>(10);
  const [marcarConDefecto, setMarcarConDefecto] = useState<boolean>(false);
  const [defectoId, setDefectoId] = useState<number>(1);
  const [cantidadDefectos, setCantidadDefectos] = useState<number>(1);
  const [obsDefecto, setObsDefecto] = useState<string>('');
  const [busqueda, setBusqueda] = useState<string>('');
  const [filtroEstado, setFiltroEstado] = useState<string>('Todos');
  // Quien registra ensamble solo ve su línea; los roles de consulta pueden elegir una o todas
  const [filtroLinea, setFiltroLinea] = useState<string>('todas');
  const [registroSeleccionadoId, setRegistroSeleccionadoId] = useState<number | null>(conteosEnsamble[0]?.id ?? null);
  const [modalDetalle, setModalDetalle] = useState<boolean>(false);
  const [mensaje, setMensaje] = useState<{ tipo: 'ok' | 'err'; texto: string } | null>(null);
  const cantidadInputRef = useRef<HTMLInputElement>(null);

  const ordenActiva = ordenesLinea.find((o) => o.id === ordenSeleccionadaId) || ordenesLinea[0];
  const nombreTurno = (idTurno: number) => CATALOGO_TURNOS.find((t) => t.id === idTurno)?.nombre_turno || `Turno ${idTurno}`;

  // Totales de la línea y turno actuales (solo lo de hoy)
  const conteosTurnoHoy = conteosEnsamble.filter(
    (c) => c.id_linea === sesion.linea.id && c.id_turno === sesion.turno.id && c.fecha_hora.substring(0, 10) === hoyUtc()
  );
  const totalPiezasTurno = conteosTurnoHoy.reduce((sum, c) => sum + c.cantidad, 0);

  // RF-05 / RF-06: objetivo real del turno y la línea (suma de modelos), definido en Órdenes
  const [objetivoTurno, setObjetivoTurno] = useState<number | null>(null);
  useEffect(() => {
    let vigente = true;
    reportesApi.objetivos({ fecha: hoyUtc(), id_turno: sesion.turno.id, id_linea: sesion.linea.id }).then((res) => {
      if (!vigente) return;
      const total = res.ok ? res.data.reduce((s, o) => s + Number(o.cantidad_objetivo || 0), 0) : 0;
      setObjetivoTurno(total > 0 ? total : null);
    });
    return () => {
      vigente = false;
    };
  }, [sesion.turno.id, sesion.linea.id]);
  // DOC-03: exportar el reporte de ensamble de la línea de la sesión en el rango elegido
  const [exportDesde, setExportDesde] = useState<string>(hoyUtc());
  const [exportHasta, setExportHasta] = useState<string>(hoyUtc());
  const exportarEnsamble = async () => {
    const res = await descargarArchivo(
      `/ensamble/exportar${aQuery({ fecha_desde: exportDesde, fecha_hasta: exportHasta, id_linea: sesion.linea.id })}`
    );
    if (!res.ok) {
      setMensaje({ tipo: 'err', texto: res.error || 'No se pudo exportar el reporte de ensamble' });
      return;
    }
    const url = URL.createObjectURL(res.data);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Reporte_Ensamble_${sesion.linea.nombre_linea}_${exportDesde}_${exportHasta}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };
  const textoObjetivo = objetivoTurno === null ? 'sin objetivo' : String(objetivoTurno);

  // Piezas con defecto de los registros de hoy en este turno y línea
  const totalDefectosTurno = conteosTurnoHoy.reduce((sum, c) => sum + (c.piezas_defecto ?? 0), 0);

  const conteosFiltrados = conteosEnsamble
    .map((c) => {
      const ord = ordenes.find((o) => o.id === c.id_orden);
      // El estado sale de los defectos de ESTE registro, no de otros registros de la misma orden
      const defectuosas = c.piezas_defecto ?? 0;
      return {
        ...c,
        folio: ord?.folio || `ORD-${c.id_orden}`,
        modelo: ord?.modelo_nombre || '--',
        defectuosas,
        estadoLabel: defectuosas > 0 ? 'Con defecto' : 'Bien',
      };
    })
    .filter((item) => {
      const q = busqueda.trim().toLowerCase();
      const matchTexto = !q || item.folio.toLowerCase().includes(q) || item.modelo.toLowerCase().includes(q);
      const matchEstado = filtroEstado === 'Todos' || item.estadoLabel === filtroEstado;
      const matchLinea = puedeOperar ? item.id_linea === sesion.linea.id : filtroLinea === 'todas' || item.id_linea === Number(filtroLinea);
      return matchTexto && matchEstado && matchLinea;
    });

  const paginacion = usePaginacion(conteosFiltrados, `${busqueda}|${filtroEstado}|${filtroLinea}`);
  const registroSeleccionado =
    conteosFiltrados.find((c) => c.id === registroSeleccionadoId) || conteosFiltrados[0] || null;

  const limpiarFormulario = () => {
    setCantidadPiezas(10);
    setMarcarConDefecto(false);
    setCantidadDefectos(1);
    setObsDefecto('');
  };

  const handleGuardarRegistro = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!puedeOperar) {
      setMensaje({ tipo: 'err', texto: 'Su rol actual es de solo lectura en Ensamble (RN-14).' });
      return;
    }
    if (!ordenActiva) {
      setMensaje({ tipo: 'err', texto: 'Seleccione una orden válida' });
      return;
    }
    if (marcarConDefecto && cantidadDefectos > cantidadPiezas) {
      setMensaje({ tipo: 'err', texto: 'Las piezas con defecto no pueden ser más que las piezas ensambladas en este registro.' });
      return;
    }
    const res = await registrarConteoEnsamble(ordenActiva.id, cantidadPiezas);
    if (!res.ok) {
      setMensaje({ tipo: 'err', texto: res.error || 'Error al registrar conteo' });
      return;
    }
    if (marcarConDefecto) {
      const resDef = await registrarDefectoEnsamble(ordenActiva.id, defectoId, cantidadDefectos, obsDefecto);
      if (!resDef.ok) {
        setMensaje({ tipo: 'err', texto: resDef.error || 'Conteo guardado, pero falló registro de defecto' });
        return;
      }
      setMensaje({
        tipo: 'ok',
        texto: `Registro guardado (+${cantidadPiezas} pzas y ${cantidadDefectos} defecto(s) en ${ordenActiva.folio})`,
      });
      setObsDefecto('');
      setMarcarConDefecto(false);
    } else {
      setMensaje({ tipo: 'ok', texto: `Conteo registrado: +${cantidadPiezas} piezas en orden ${ordenActiva.folio}` });
    }
  };

  return (
    <div className="station-container">
      {/* HEADER INDUSTRIAL */}
      <div className="station-header">
        <div className="station-header-left">
          <div className="station-deco-sq">02</div>
          <div className="station-title-box">
            <span className="station-badge-code">Módulo 02 · Conteo de Línea</span>
            <h1 className="station-title">Ensamble Mecánico y Estructural</h1>
            <span className="station-subtitle">
              Línea activa: {sesion.linea.nombre_linea} | Turno: {sesion.turno.nombre_turno} | Operador: {sesion.usuario.nombre_completo}
            </span>
          </div>
        </div>
        <div className="station-header-right">
          <div style={{ textAlign: 'right', fontFamily: 'var(--font-mono)' }}>
            <span style={{ fontSize: '0.65rem', color: 'var(--carbon-900)', textTransform: 'uppercase' }}>
              OBJETIVO DEL TURNO:
            </span>
            <div style={{ fontSize: '1.4rem', fontWeight: 700, color: 'var(--text-main)' }}>
              {totalPiezasTurno} / {textoObjetivo} PZAS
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
            <span className="kpi-label">ENSAMBLADAS HOY</span>
            <span className="kpi-value">{totalPiezasTurno}</span>
            <span className="kpi-delta" style={{ color: 'var(--ok)' }}>
              [Línea {sesion.linea.nombre_linea}]
            </span>
          </div>
          <div className="kpi-card">
            <span className="kpi-label">DEFECTOS DE ENSAMBLE</span>
            <span className="kpi-value">{totalDefectosTurno}</span>
            <span className="kpi-delta" style={{ color: totalDefectosTurno > 0 ? 'var(--warn)' : 'var(--ok)' }}>
              [Fallas mecánicas]
            </span>
          </div>
          <div className="kpi-card">
            <span className="kpi-label">ORDEN EN TRABAJO</span>
            <span className="kpi-value" style={{ fontSize: '1.4rem' }}>
              {ordenActiva?.folio || 'N/A'}
            </span>
            <span className="kpi-delta" style={{ color: 'var(--carbon-900)' }}>
              {ordenActiva?.modelo_nombre} - {ordenActiva?.color_nombre}
            </span>
          </div>
          <div className="kpi-card">
            <span className="kpi-label">AVANCE DE ORDEN</span>
            <span className="kpi-value" style={{ fontSize: '1.4rem' }}>
              {ordenActiva ? `${ordenActiva.piezas_ensambladas || 0} / ${ordenActiva.cantidad}` : '0 / 0'}
            </span>
            <span className="kpi-delta" style={{ color: 'var(--text-muted)' }}>
              Destino: {ordenActiva?.cliente_nombre || 'N/A'}
            </span>
          </div>
        </div>

        {/* WORK AREA: TABLA IZQ (PDF ORIGINAL) + REGISTRO DER */}
        <div style={{ display: 'grid', gridTemplateColumns: '1.5fr 1fr', gap: '1.5rem', alignItems: 'start' }}>
          {/* TABLA DE UNIDADES ENSAMBLADAS */}
          <div className="panel">
            <div className="panel-header">
              <span className="panel-title">UNIDADES ENSAMBLADAS · {sesion.turno.nombre_turno.toUpperCase()}</span>
              <span className="badge badge-accent">
                {totalPiezasTurno} ENSAMBLADAS · OBJ: {textoObjetivo} · {totalDefectosTurno} CON DEFECTO
              </span>
            </div>
            {/* BARRA DE FILTROS (SPEC ORIGINAL) */}
            <div
              style={{
                display: 'flex',
                gap: '0.75rem',
                alignItems: 'center',
                padding: '0.75rem 1rem',
                borderBottom: '1px solid var(--border-default)',
                background: 'var(--bg-surface-elevated)',
                flexWrap: 'wrap',
              }}
            >
              <input
                type="text"
                placeholder="Buscar por orden o modelo..."
                className="form-input"
                style={{ flex: 1, minWidth: '180px', height: '36px', fontSize: '0.82rem' }}
                value={busqueda}
                onChange={(e) => setBusqueda(e.target.value)}
              />
              {/* Estado y Línea comparten el mismo renglón (la mitad cada uno); la línea solo la eligen los roles de consulta */}
              <div style={{ display: 'flex', gap: '0.75rem', flex: '1 1 280px', minWidth: 0 }}>
                <select
                  className="form-select"
                  style={{ height: '36px', fontSize: '0.82rem', flex: 1, minWidth: 0 }}
                  value={filtroEstado}
                  onChange={(e) => setFiltroEstado(e.target.value)}
                >
                  <option value="Todos">Estado: Todos</option>
                  <option value="Bien">Bien</option>
                  <option value="Con defecto">Con defecto</option>
                </select>
                {!puedeOperar && (
                  <select
                    className="form-select"
                    style={{ height: '36px', fontSize: '0.82rem', flex: 1, minWidth: 0 }}
                    value={filtroLinea}
                    onChange={(e) => setFiltroLinea(e.target.value)}
                  >
                    <option value="todas">Línea: Todas</option>
                    {CATALOGO_LINEAS.map((l) => (
                      <option key={l.id} value={String(l.id)}>
                        Línea: {l.nombre_linea}
                      </option>
                    ))}
                  </select>
                )}
              </div>
              <button
                type="button"
                disabled={!puedeOperar}
                className="btn btn-primary"
                style={{ height: '36px', padding: '0 14px', fontSize: '0.78rem', whiteSpace: 'nowrap' }}
                onClick={() => cantidadInputRef.current?.focus()}
              >
                + Registrar
              </button>
            </div>
            <div className="panel-body" style={{ padding: 0 }}>
              <div className="table-container">
                <table className="tech-table">
                  <thead>
                    <tr>
                      <th>ORDEN</th>
                      <th>MODELO</th>
                      <th>TURNO</th>
                      <th>OPERADOR</th>
                      <th>CANT.</th>
                      <th>HORA</th>
                      <th>ESTADO</th>
                      <th>DEFECTUOSAS</th>
                    </tr>
                  </thead>
                  <tbody>
                    {conteosFiltrados.length === 0 ? (
                      <tr>
                        <td colSpan={8} style={{ textAlign: 'center', color: 'var(--text-muted)', padding: '1.5rem' }}>
                          [SIN REGISTROS EN EL TURNO CON ESE FILTRO]
                        </td>
                      </tr>
                    ) : (
                      paginacion.visibles.map((c) => {
                        const sel = registroSeleccionado?.id === c.id;
                        return (
                          <tr
                            key={c.id}
                            onClick={() => setRegistroSeleccionadoId(c.id)}
                            style={{
                              cursor: 'pointer',
                              background: sel ? 'rgba(255, 250, 0, 0.12)' : undefined,
                            }}
                          >
                            <td style={{ fontWeight: 700, color: 'var(--carbon-900)', fontFamily: 'var(--font-mono)' }}>
                              {c.folio}
                            </td>
                            <td>{c.modelo}</td>
                            <td>L{c.id_linea} / {nombreTurno(c.id_turno)}</td>
                            <td>{sesion.usuario.nombre_completo}</td>
                            <td style={{ fontFamily: 'var(--font-mono)', fontWeight: 800 }}>+{c.cantidad}</td>
                            <td style={{ fontFamily: 'var(--font-mono)', fontSize: '0.75rem' }}>{utcTextoALocal(c.fecha_hora)}</td>
                            <td>
                              <span className={`badge ${c.estadoLabel === 'Con defecto' ? 'badge-warn' : 'badge-ok'}`}>
                                {c.estadoLabel}
                              </span>
                            </td>
                            <td style={{ fontFamily: 'var(--font-mono)', fontWeight: 700 }}>
                              {c.defectuosas === 0 ? 'Ninguno' : `${c.defectuosas} pzas`}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
              <Paginacion {...paginacion} />
              {/* PIE DE SELECCIÓN (SPEC ORIGINAL) */}
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  padding: '0.65rem 1rem',
                  borderTop: '1px solid var(--border-default)',
                  background: 'var(--bg-surface-elevated)',
                  fontFamily: 'var(--font-mono)',
                  fontSize: '0.75rem',
                }}
              >
                <span>
                  Seleccionada: <strong>{registroSeleccionado ? registroSeleccionado.folio : 'Ninguna'}</strong>
                </span>
                <div style={{ display: 'flex', gap: '0.45rem' }}>
                  <button
                    type="button"
                    disabled={!registroSeleccionado}
                    onClick={() => setModalDetalle(true)}
                    className="btn btn-outline"
                    style={{ height: '1.9rem', padding: '0 0.65rem', fontSize: '0.7rem' }}
                  >
                    VER DETALLE
                  </button>
                  <button
                    type="button"
                    disabled={!registroSeleccionado || !puedeOperar}
                    onClick={() => {
                      if (registroSeleccionado) {
                        setOrdenSeleccionadaId(registroSeleccionado.id_orden);
                      }
                      setMarcarConDefecto(true);
                      cantidadInputRef.current?.focus();
                    }}
                    className="btn btn-outline"
                    style={{ height: '1.9rem', padding: '0 0.65rem', fontSize: '0.7rem' }}
                  >
                    MARCAR DEFECTO
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* COLUMNA DERECHA: REGISTRAR ENSAMBLE (SPEC ORIGINAL) */}
          <div className="panel">
            <div className="panel-header">
              <span className="panel-title">REGISTRAR ENSAMBLE (P-11, P-14, F-03)</span>
              <span className="badge badge-accent">CONTEO POR LOTE</span>
              {/* DOC-03: reporte en CSV (Excel) */}
              <span style={{ display: 'flex', gap: '0.4rem', alignItems: 'center', fontSize: '0.7rem' }} title="Rango de fechas del reporte CSV; no afecta la tabla ni el registro">
                <span style={{ fontWeight: 700 }}>REPORTE DEL</span>
                <input type="date" className="form-input" style={{ height: '1.9rem', width: '9.5rem' }} value={exportDesde} onChange={(e) => setExportDesde(e.target.value)} />
                <span style={{ fontWeight: 700 }}>AL</span>
                <input type="date" className="form-input" style={{ height: '1.9rem', width: '9.5rem' }} value={exportHasta} onChange={(e) => setExportHasta(e.target.value)} />
                <button type="button" onClick={() => void exportarEnsamble()} className="btn btn-carbon" style={{ height: '1.9rem', fontSize: '0.68rem' }}>
                  EXPORTAR CSV
                </button>
              </span>
            </div>
            <div className="panel-body">
              <form onSubmit={handleGuardarRegistro} style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                <div className="form-group">
                  <label className="form-label">ORDEN DE PRODUCCIÓN</label>
                  <select
                    className="form-select"
                    value={ordenActiva?.id || ordenSeleccionadaId}
                    onChange={(e) => setOrdenSeleccionadaId(Number(e.target.value))}
                  >
                    {ordenesLinea.length === 0 && <option value={0}>Sin órdenes pendientes de ensamble en esta línea</option>}
                    {ordenesLinea.map((ord) => (
                      <option key={ord.id} value={ord.id}>
                        {ord.folio} - {ord.modelo_nombre} ({ord.color_nombre}) [{ord.cliente_nombre}] {`(L${ord.id_linea_asignada})`}
                      </option>
                    ))}
                  </select>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
                  <div className="form-group">
                    <label className="form-label">MODELO</label>
                    <input
                      type="text"
                      readOnly
                      className="form-input"
                      value={ordenActiva?.modelo_nombre || '--'}
                    />
                  </div>
                  <div className="form-group">
                    <label className="form-label">OPERADOR</label>
                    <input
                      type="text"
                      readOnly
                      className="form-input"
                      value={sesion.usuario.nombre_completo}
                    />
                  </div>
                </div>

                <div className="form-group">
                  <label className="form-label">CANTIDAD ENSAMBLADA (PIEZAS)</label>
                  <input
                    ref={cantidadInputRef}
                    type="number"
                    min={1}
                    required
                    className="form-input"
                    value={cantidadPiezas}
                    onChange={(e) => setCantidadPiezas(Number(e.target.value))}
                  />
                  <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.5rem' }}>
                    {[1, 5, 10, 20].map((num) => (
                      <button
                        key={num}
                        type="button"
                        onClick={() => setCantidadPiezas(num)}
                        className="btn btn-dark"
                        style={{ height: '1.9rem', flex: 1, fontSize: '0.7rem' }}
                      >
                        +{num}
                      </button>
                    ))}
                  </div>
                </div>

                {/* CHECKBOX DEFECTO (SPEC ORIGINAL) */}
                <div style={{ border: '1px solid var(--border-default)', padding: '0.75rem', background: 'var(--bg-surface-elevated)' }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.8rem', fontWeight: 700, cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={marcarConDefecto}
                      onChange={(e) => setMarcarConDefecto(e.target.checked)}
                    />
                    Marcar pieza(s) con defecto
                  </label>
                  {marcarConDefecto && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem', marginTop: '0.75rem' }}>
                      <div className="form-group">
                        <label className="form-label">CATÁLOGO DE DEFECTO OFICIAL</label>
                        <select
                          className="form-select"
                          value={defectoId}
                          onChange={(e) => setDefectoId(Number(e.target.value))}
                        >
                          {CATALOGO_DEFECTOS_OFICIALES.filter((d) => d.categoria === 'Apariencia' || d.categoria === 'Ensamble' || d.categoria === 'Funcional').map((d) => (
                            <option key={d.id} value={d.id}>
                              [{d.categoria.toUpperCase()}] {d.descripcion} ({d.severidad})
                            </option>
                          ))}
                        </select>
                      </div>
                      <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'flex-end' }}>
                        <div className="form-group" style={{ flex: 1 }}>
                          <label className="form-label">CANTIDAD AFECTADA</label>
                          <input
                            type="number"
                            min={1}
                            className="form-input"
                            value={cantidadDefectos}
                            onChange={(e) => setCantidadDefectos(Number(e.target.value))}
                          />
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                <div className="form-group">
                  <label className="form-label">OBSERVACIONES</label>
                  <textarea
                    rows={2}
                    placeholder="Notas de línea, torque o causa raíz..."
                    className="form-textarea"
                    value={obsDefecto}
                    onChange={(e) => setObsDefecto(e.target.value)}
                  />
                </div>

                <div style={{ display: 'flex', gap: '0.75rem' }}>
                  <button type="button" onClick={limpiarFormulario} className="btn btn-outline" style={{ flex: 1 }}>
                    CANCELAR
                  </button>
                  <button type="submit" disabled={!puedeOperar} className="btn btn-yellow" style={{ flex: 1.5 }}>
                    GUARDAR REGISTRO
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      </div>

      {/* MODAL DETALLE REGISTRO ENSAMBLE */}
      {modalDetalle && registroSeleccionado && (
        <div className="modal-overlay">
          <div className="modal-content">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
              <span className="station-title" style={{ fontSize: '1.15rem' }}>
                DETALLE DE ENSAMBLE · {registroSeleccionado.folio}
              </span>
              <button onClick={() => setModalDetalle(false)} className="btn btn-outline" style={{ height: '2rem' }}>
                CERRAR
              </button>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem', fontSize: '0.85rem' }}>
              <div><strong>Modelo:</strong> {registroSeleccionado.modelo}</div>
              <div><strong>Estado:</strong> {registroSeleccionado.estadoLabel}</div>
              <div><strong>Cantidad:</strong> +{registroSeleccionado.cantidad} piezas</div>
              <div>
                <strong>Piezas con defecto:</strong>{' '}
                {registroSeleccionado.defectuosas === 0
                  ? 'Ninguna'
                  : `${registroSeleccionado.defectuosas} de ${registroSeleccionado.cantidad} (${Math.round((registroSeleccionado.defectuosas / registroSeleccionado.cantidad) * 100)}%)`}
              </div>
              <div><strong>Línea / Turno:</strong> Línea {registroSeleccionado.id_linea} / {nombreTurno(registroSeleccionado.id_turno)}</div>
              <div><strong>Hora registro:</strong> {utcTextoALocal(registroSeleccionado.fecha_hora)}</div>
              <div><strong>Operador:</strong> {sesion.usuario.nombre_completo}</div>
            </div>
            {registroSeleccionado.defectuosas > 0 && (
              <div style={{ marginTop: '0.9rem', fontSize: '0.82rem' }}>
                <strong>Defectos registrados:</strong>
                <ul style={{ margin: '0.35rem 0 0 1.25rem', padding: 0 }}>
                  {defectosEnsamble
                    .filter((d) => d.id_ensamble === registroSeleccionado.id)
                    .map((d) => (
                      <li key={d.id}>
                        {d.defecto_descripcion || 'Defecto de ensamble'} — {d.cantidad} pza(s){d.observaciones ? ` · ${d.observaciones}` : ''}
                      </li>
                    ))}
                </ul>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
