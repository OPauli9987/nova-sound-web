import { useEffect, useState } from 'react';
import { reportesApi, type CajasPorCliente } from '../../services/apiClient';

// RF-24: cajas en preparación, pendientes de embarcar, en embarque programado y embarcadas, por cliente
export default function CajasPorClientePanel({ refrescar = 0 }: { refrescar?: number }) {
  const [filas, setFilas] = useState<CajasPorCliente[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let vigente = true;
    reportesApi.cajasPorCliente().then((res) => {
      if (!vigente) return;
      if (res.ok) {
        setFilas(res.data);
        setError(null);
      } else {
        setError(res.error);
      }
    });
    return () => {
      vigente = false;
    };
  }, [refrescar]);

  return (
    <div className="panel">
      <div className="panel-header">
        <span className="panel-title">CAJAS POR CLIENTE (RF-24)</span>
        <span className="badge badge-info">{filas.reduce((s, f) => s + f.total_cajas, 0)} CAJAS</span>
      </div>
      <div className="panel-body" style={{ padding: 0 }}>
        {error ? (
          <div style={{ padding: '1rem', color: 'var(--danger)', fontSize: '0.8rem' }}>{error}</div>
        ) : (
          <table className="tech-table">
            <thead>
              <tr>
                <th>CLIENTE</th>
                <th>EN PREPARACIÓN</th>
                <th>PENDIENTES DE EMBARCAR</th>
                <th>EN EMBARQUE PROGRAMADO</th>
                <th>EMBARCADAS</th>
                <th>TOTAL</th>
              </tr>
            </thead>
            <tbody>
              {filas.map((f) => (
                <tr key={f.id_cliente}>
                  <td style={{ fontWeight: 700 }}>{f.nombre_cliente}</td>
                  <td>{f.cajas_en_preparacion}</td>
                  <td style={{ color: f.cajas_pendientes_embarque > 0 ? 'var(--warn)' : undefined }}>{f.cajas_pendientes_embarque}</td>
                  <td>{f.cajas_en_embarque_programado}</td>
                  <td style={{ color: 'var(--ok)' }}>{f.cajas_embarcadas}</td>
                  <td style={{ fontFamily: 'var(--font-mono)' }}>{f.total_cajas}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
