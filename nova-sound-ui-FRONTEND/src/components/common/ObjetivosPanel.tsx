import React, { useEffect, useState } from 'react';
import { CATALOGO_LINEAS, CATALOGO_MODELOS, CATALOGO_TURNOS } from '../../context/PlantaContext';
import { reportesApi, type ApiRow } from '../../services/apiClient';

const hoyUtc = () => new Date().toISOString().split('T')[0];

// RF-05: objetivos de producción por fecha, turno, línea y modelo (Subgerente y Gerente de Producción)
export default function ObjetivosPanel({ puedeEditar }: { puedeEditar: boolean }) {
  const [fecha, setFecha] = useState<string>(hoyUtc());
  const [idTurno, setIdTurno] = useState<number>(CATALOGO_TURNOS[0]?.id || 1);
  const [idLinea, setIdLinea] = useState<number>(CATALOGO_LINEAS[0]?.id || 1);
  const [idModelo, setIdModelo] = useState<number>(CATALOGO_MODELOS[0]?.id || 1);
  const [cantidad, setCantidad] = useState<string>('');
  const [objetivos, setObjetivos] = useState<ApiRow[]>([]);
  const [version, setVersion] = useState<number>(0);
  const [mensaje, setMensaje] = useState<{ tipo: 'ok' | 'err'; texto: string } | null>(null);

  useEffect(() => {
    let vigente = true;
    reportesApi.objetivos({ fecha }).then((res) => {
      if (vigente) setObjetivos(res.ok ? res.data : []);
    });
    return () => {
      vigente = false;
    };
  }, [fecha, version]);

  const guardar = async (e: React.FormEvent) => {
    e.preventDefault();
    const n = Number(cantidad);
    if (!Number.isInteger(n) || n <= 0) {
      setMensaje({ tipo: 'err', texto: 'La cantidad objetivo debe ser un número entero mayor a 0.' });
      return;
    }
    const res = await reportesApi.guardarObjetivo({ fecha, id_turno: idTurno, id_linea: idLinea, id_modelo: idModelo, cantidad_objetivo: n });
    if (res.ok) {
      setMensaje({ tipo: 'ok', texto: 'Objetivo guardado.' });
      setCantidad('');
      setVersion((v) => v + 1);
    } else {
      setMensaje({ tipo: 'err', texto: res.error });
    }
  };

  return (
    <div className="panel">
      <div className="panel-header">
        <span className="panel-title">OBJETIVOS DE PRODUCCIÓN POR TURNO (RF-05)</span>
        <span className="badge badge-accent">{objetivos.length} DEFINIDOS</span>
      </div>
      <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
        {mensaje && (
          <div style={{ fontSize: '0.78rem', fontWeight: 700, color: mensaje.tipo === 'ok' ? 'var(--ok)' : 'var(--danger)' }}>{mensaje.texto}</div>
        )}
        <form onSubmit={guardar} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: '0.5rem', alignItems: 'end' }}>
          <label className="form-label">
            FECHA
            <input type="date" className="form-input" value={fecha} onChange={(e) => setFecha(e.target.value)} />
          </label>
          <label className="form-label">
            TURNO
            <select className="form-select" value={idTurno} onChange={(e) => setIdTurno(Number(e.target.value))}>
              {CATALOGO_TURNOS.map((t) => (
                <option key={t.id} value={t.id}>{t.nombre_turno}</option>
              ))}
            </select>
          </label>
          <label className="form-label">
            LÍNEA
            <select className="form-select" value={idLinea} onChange={(e) => setIdLinea(Number(e.target.value))}>
              {CATALOGO_LINEAS.map((l) => (
                <option key={l.id} value={l.id}>{l.nombre_linea}</option>
              ))}
            </select>
          </label>
          <label className="form-label">
            MODELO
            <select className="form-select" value={idModelo} onChange={(e) => setIdModelo(Number(e.target.value))}>
              {CATALOGO_MODELOS.map((m) => (
                <option key={m.id} value={m.id}>{m.nombre_modelo}</option>
              ))}
            </select>
          </label>
          <label className="form-label">
            PIEZAS OBJETIVO
            <input type="number" min={1} step={1} className="form-input" value={cantidad} onChange={(e) => setCantidad(e.target.value)} />
          </label>
          <button type="submit" disabled={!puedeEditar} className="btn btn-yellow" style={{ height: '2.4rem' }}>
            GUARDAR OBJETIVO
          </button>
        </form>
        <table className="tech-table">
          <thead>
            <tr>
              <th>FECHA</th>
              <th>TURNO</th>
              <th>LÍNEA</th>
              <th>MODELO</th>
              <th>OBJETIVO</th>
            </tr>
          </thead>
          <tbody>
            {objetivos.length === 0 && (
              <tr>
                <td colSpan={5} style={{ textAlign: 'center', color: 'var(--text-muted)' }}>Sin objetivos para esta fecha</td>
              </tr>
            )}
            {objetivos.map((o) => (
              <tr key={String(o.id)}>
                <td style={{ fontFamily: 'var(--font-mono)' }}>{String(o.fecha).substring(0, 10)}</td>
                <td>{String(o.nombre_turno)}</td>
                <td>{String(o.nombre_linea)}</td>
                <td>{String(o.nombre_modelo)}</td>
                <td style={{ fontWeight: 800 }}>{String(o.cantidad_objetivo)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
