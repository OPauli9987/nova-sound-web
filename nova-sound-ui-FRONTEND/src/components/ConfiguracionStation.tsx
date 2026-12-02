import React, { useEffect, useState } from 'react';
import { usePlanta, NOMBRES_ROLES } from '../context/PlantaContext';
import { adminApi, descargarArchivo, type ApiRow, type ResumenSistema, type TipoCatalogo } from '../services/apiClient';
import { formatearCambio } from '../utils/formatoAuditoria';

type TabSistema = 'dashboard' | 'usuarios' | 'catalogos' | 'parametros' | 'bitacora' | 'respaldos';

interface Usuario {
  id: number;
  nomina: string;
  nombre_completo: string;
  usuario_login: string;
  id_rol: number;
  activo: boolean;
}

type TipoCampo = 'texto' | 'numero' | 'si_no' | 'opciones';

// RF-32: campos editables de cada catálogo (los mismos que valida el backend)
const CAMPOS_CATALOGO: Record<TipoCatalogo, Array<{ campo: string; etiqueta: string; tipo: TipoCampo; opciones?: string[] }>> = {
  modelos: [
    { campo: 'nombre_modelo', etiqueta: 'MODELO', tipo: 'texto' },
    { campo: 'capacidad_caja', etiqueta: 'PIEZAS POR CAJA', tipo: 'numero' },
    { campo: 'descripcion', etiqueta: 'DESCRIPCIÓN', tipo: 'texto' },
  ],
  colores: [{ campo: 'nombre_color', etiqueta: 'COLOR', tipo: 'texto' }],
  clientes: [
    { campo: 'nombre_cliente', etiqueta: 'CLIENTE', tipo: 'texto' },
    { campo: 'tipo_cliente', etiqueta: 'TIPO', tipo: 'texto' },
    { campo: 'permite_mezcla_colores', etiqueta: 'MEZCLA DE COLORES', tipo: 'si_no' },
    { campo: 'requiere_etiqueta', etiqueta: 'REQUIERE ETIQUETA', tipo: 'si_no' },
    { campo: 'requisitos_empaque', etiqueta: 'REQUISITOS DE EMPAQUE', tipo: 'texto' },
  ],
  defectos: [
    { campo: 'categoria', etiqueta: 'CATEGORÍA', tipo: 'opciones', opciones: ['Apariencia', 'Funcional', 'Identificación', 'Empaque'] },
    { campo: 'descripcion', etiqueta: 'DESCRIPCIÓN', tipo: 'texto' },
    { campo: 'severidad', etiqueta: 'SEVERIDAD', tipo: 'opciones', opciones: ['Crítico', 'Mayor', 'Menor'] },
  ],
};

const formatoFecha = (v: unknown) => String(v ?? '').replace('T', ' ').substring(0, 16);

const PREFIJO_NOMINA_POR_ROL: Record<number, string> = {
  1: 'NS-OP',
  2: 'NS-LD',
  3: 'NS-CA',
  4: 'NS-AL',
  5: 'NS-SA',
  6: 'NS-SP',
  7: 'NS-GP',
  8: 'NS-PL',
  9: 'NS-AD',
};

function generarNominaPorRol(rolId: number, listaUsuarios: Usuario[]): string {
  const prefijo = PREFIJO_NOMINA_POR_ROL[rolId] || 'NS-US';
  let maxNum = 0;
  for (const u of listaUsuarios) {
    if (u.nomina.startsWith(`${prefijo}-`)) {
      const n = parseInt(u.nomina.slice(prefijo.length + 1), 10);
      if (!Number.isNaN(n) && n > maxNum) maxNum = n;
    } else if (u.id_rol === rolId) {
      maxNum = Math.max(maxNum, 1);
    }
  }
  return `${prefijo}-${String(maxNum + 1).padStart(3, '0')}`;
}

export default function ConfiguracionStation() {
  const {
    modoMantenimiento,
    mensajeMantenimiento,
    setModoMantenimiento,
    recargarCatalogos,
  } = usePlanta();

  const [pestaña, setPestaña] = useState<TabSistema>('dashboard');
  const [nuevoMensajeMantenimiento, setNuevoMensajeMantenimiento] = useState(mensajeMantenimiento);
  const [mensaje, setMensaje] = useState<{ tipo: 'ok' | 'err'; texto: string } | null>(null);
  const avisar = (tipo: 'ok' | 'err', texto: string) => setMensaje({ tipo, texto });

  // ---------------------------------------------------------------- Monitoreo (datos reales)
  const [resumen, setResumen] = useState<ResumenSistema | null>(null);
  const [errorResumen, setErrorResumen] = useState<string | null>(null);
  useEffect(() => {
    if (pestaña !== 'dashboard') return;
    let vigente = true;
    adminApi.getResumen().then((res) => {
      if (!vigente) return;
      if (res.ok) {
        setResumen(res.data);
        setErrorResumen(null);
      } else {
        setErrorResumen(res.error);
      }
    });
    return () => {
      vigente = false;
    };
  }, [pestaña, modoMantenimiento]);

  // ---------------------------------------------------------------- Usuarios (RF-32)
  const [usuarios, setUsuarios] = useState<Usuario[]>([]);
  const [versionUsuarios, setVersionUsuarios] = useState(0);
  const [busquedaUsuario, setBusquedaUsuario] = useState('');
  const [modalUsuario, setModalUsuario] = useState(false);
  const [usuarioEditando, setUsuarioEditando] = useState<Usuario | null>(null);
  const [formNomina, setFormNomina] = useState('');
  const [formNombre, setFormNombre] = useState('');
  const [formLogin, setFormLogin] = useState('');
  const [formRol, setFormRol] = useState<number>(1);
  const [formContrasena, setFormContrasena] = useState('');
  const [modalUsuarioError, setModalUsuarioError] = useState<string | null>(null);
  const [guardandoUsuario, setGuardandoUsuario] = useState(false);

  useEffect(() => {
    let vigente = true;
    adminApi.getUsuarios().then((res) => {
      if (!vigente) return;
      if (res.ok) {
        setUsuarios(
          res.data.map((u: ApiRow) => ({
            id: Number(u.id),
            nomina: String(u.nomina),
            nombre_completo: String(u.nombre_completo),
            usuario_login: String(u.usuario_login),
            id_rol: Number(u.id_rol),
            activo: Boolean(u.activo),
          }))
        );
      } else {
        setMensaje({ tipo: 'err', texto: res.error });
      }
    });
    return () => {
      vigente = false;
    };
  }, [versionUsuarios]);

  const usuariosFiltrados = usuarios.filter((u) => {
    const q = busquedaUsuario.trim().toLowerCase();
    return !q || u.nomina.toLowerCase().includes(q) || u.nombre_completo.toLowerCase().includes(q) || u.usuario_login.toLowerCase().includes(q);
  });

  const abrirModalUsuario = (u?: Usuario) => {
    const rolInicial = u?.id_rol ?? 1;
    setUsuarioEditando(u ?? null);
    setFormNomina(u ? u.nomina : generarNominaPorRol(rolInicial, usuarios));
    setFormNombre(u?.nombre_completo ?? '');
    setFormLogin(u?.usuario_login ?? '');
    setFormRol(rolInicial);
    setFormContrasena('');
    setModalUsuarioError(null);
    setModalUsuario(true);
  };

  const guardarUsuarioModal = async (e: React.FormEvent) => {
    e.preventDefault();
    setModalUsuarioError(null);
    setGuardandoUsuario(true);
    const datos = { nomina: formNomina.trim(), nombre_completo: formNombre.trim(), usuario_login: formLogin.trim(), id_rol: formRol };
    const res = usuarioEditando
      ? await adminApi.actualizarUsuario(usuarioEditando.id, { ...datos, ...(formContrasena ? { contrasena: formContrasena } : {}) })
      : await adminApi.crearUsuario({ ...datos, contrasena: formContrasena });
    setGuardandoUsuario(false);
    if (!res.ok) {
      setModalUsuarioError(res.error);
      return;
    }
    setModalUsuario(false);
    setVersionUsuarios((v) => v + 1);
    avisar(
      'ok',
      usuarioEditando
        ? `Usuario ${datos.usuario_login} (${datos.nomina}) actualizado correctamente.`
        : `Usuario ${datos.usuario_login} (${datos.nomina}) creado correctamente.`
    );
  };

  const cambiarEstadoUsuario = async (u: Usuario) => {
    if (!window.confirm(u.activo ? `¿Dar de baja a ${u.nombre_completo}? Ya no podrá iniciar sesión.` : `¿Reactivar a ${u.nombre_completo}?`)) return;
    const res = await adminApi.cambiarEstadoUsuario(u.id);
    if (!res.ok) {
      avisar('err', res.error);
      return;
    }
    avisar('ok', `${u.nombre_completo}: ${u.activo ? 'dado de baja' : 'reactivado'}.`);
    setVersionUsuarios((v) => v + 1);
  };

  // ---------------------------------------------------------------- Catálogos (RF-32)
  const [subTabCatalogo, setSubTabCatalogo] = useState<TipoCatalogo>('modelos');
  const [filasCatalogo, setFilasCatalogo] = useState<ApiRow[]>([]);
  const [versionCatalogo, setVersionCatalogo] = useState(0);
  const [modalCatalogo, setModalCatalogo] = useState(false);
  const [registroEditando, setRegistroEditando] = useState<ApiRow | null>(null);
  const [formCatalogo, setFormCatalogo] = useState<Record<string, string | boolean>>({});

  useEffect(() => {
    let vigente = true;
    adminApi.getCatalogo(subTabCatalogo).then((res) => {
      if (vigente) setFilasCatalogo(res.ok ? res.data : []);
    });
    return () => {
      vigente = false;
    };
  }, [subTabCatalogo, versionCatalogo]);

  const abrirModalCatalogo = (fila?: ApiRow) => {
    const valores: Record<string, string | boolean> = {};
    for (const c of CAMPOS_CATALOGO[subTabCatalogo]) {
      const v = fila?.[c.campo];
      valores[c.campo] = c.tipo === 'si_no' ? Boolean(v) : v === null || v === undefined ? (c.opciones?.[0] ?? '') : String(v);
    }
    setRegistroEditando(fila ?? null);
    setFormCatalogo(valores);
    setModalCatalogo(true);
  };

  const payloadCatalogo = () => {
    const payload: Record<string, unknown> = {};
    for (const c of CAMPOS_CATALOGO[subTabCatalogo]) {
      const v = formCatalogo[c.campo];
      payload[c.campo] = c.tipo === 'numero' ? Number(v) : c.tipo === 'si_no' ? Boolean(v) : String(v ?? '');
    }
    return payload;
  };

  const tras = async (ok: boolean, error: string | undefined, texto: string) => {
    if (!ok) {
      avisar('err', error || 'No se pudo guardar el catálogo');
      return false;
    }
    avisar('ok', texto);
    setVersionCatalogo((v) => v + 1);
    await recargarCatalogos();
    return true;
  };

  const guardarCatalogoModal = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = registroEditando
      ? await adminApi.actualizarCatalogo(subTabCatalogo, Number(registroEditando.id), payloadCatalogo())
      : await adminApi.crearCatalogo(subTabCatalogo, payloadCatalogo());
    if (await tras(res.ok, res.ok ? undefined : res.error, registroEditando ? 'Registro actualizado.' : 'Registro agregado al catálogo.')) {
      setModalCatalogo(false);
    }
  };

  const cambiarEstadoCatalogo = async (fila: ApiRow) => {
    const activo = fila.activo !== false;
    const res = await adminApi.actualizarCatalogo(subTabCatalogo, Number(fila.id), { activo: !activo });
    await tras(res.ok, res.ok ? undefined : res.error, activo ? 'Registro desactivado (se conserva en el historial).' : 'Registro reactivado.');
  };

  // ---------------------------------------------------------------- Parámetros (RF-32)
  const [parametros, setParametros] = useState<ApiRow[]>([]);
  const [valoresParam, setValoresParam] = useState<Record<number, string>>({});
  const [versionParam, setVersionParam] = useState(0);

  useEffect(() => {
    let vigente = true;
    adminApi.getParametros().then((res) => {
      if (vigente && res.ok) setParametros(res.data);
    });
    return () => {
      vigente = false;
    };
  }, [versionParam]);

  const guardarParametro = async (p: ApiRow) => {
    const id = Number(p.id);
    const valor = valoresParam[id] ?? String(p.valor);
    const res = await adminApi.updateParametro(id, valor);
    if (!res.ok) {
      avisar('err', res.error);
      return;
    }
    avisar('ok', `Parámetro ${String(p.clave)} actualizado.`);
    setVersionParam((v) => v + 1);
  };

  const handleGuardarParametros = async (e: React.FormEvent) => {
    e.preventDefault();
    await setModoMantenimiento(modoMantenimiento, nuevoMensajeMantenimiento);
    avisar('ok', 'Mensaje de mantenimiento actualizado.');
    setVersionParam((v) => v + 1);
  };

  const toggleMantenimiento = async () => {
    const nuevoEstado = !modoMantenimiento;
    await setModoMantenimiento(nuevoEstado, nuevoMensajeMantenimiento);
    avisar('ok', nuevoEstado ? 'AVISO DE MANTENIMIENTO ACTIVADO EN TODAS LAS TERMINALES' : 'SISTEMA RESTAURADO A MODO PRODUCCIÓN');
    setVersionParam((v) => v + 1);
  };

  // ---------------------------------------------------------------- Bitácora (RF-30): filtros y paginación en el servidor
  const POR_PAGINA = 50;
  const [filtrosBit, setFiltrosBit] = useState({ fecha_desde: '', fecha_hasta: '', modulo: '', texto: '' });
  const [paginaBit, setPaginaBit] = useState(1);
  const [bitacora, setBitacora] = useState<{ total: number; modulos: string[]; filas: ApiRow[] }>({ total: 0, modulos: [], filas: [] });
  const claveBit = JSON.stringify(filtrosBit);

  useEffect(() => {
    if (pestaña !== 'bitacora') return;
    let vigente = true;
    adminApi.getBitacora({ ...JSON.parse(claveBit), pagina: paginaBit, por_pagina: POR_PAGINA }).then((res) => {
      if (!vigente) return;
      if (res.ok) setBitacora({ total: res.data.total, modulos: res.data.modulos, filas: res.data.filas });
      else setMensaje({ tipo: 'err', texto: res.error });
    });
    return () => {
      vigente = false;
    };
  }, [pestaña, claveBit, paginaBit]);
  const totalPaginasBit = Math.max(1, Math.ceil(bitacora.total / POR_PAGINA));
  const cambiarFiltroBit = (campo: keyof typeof filtrosBit, valor: string) => {
    setFiltrosBit((prev) => ({ ...prev, [campo]: valor }));
    setPaginaBit(1);
  };

  // ---------------------------------------------------------------- Respaldos (DOC-07 / D6)
  const [respaldos, setRespaldos] = useState<ApiRow[]>([]);
  const [versionRespaldos, setVersionRespaldos] = useState(0);
  const [generando, setGenerando] = useState(false);

  useEffect(() => {
    let vigente = true;
    adminApi.getRespaldos().then((res) => {
      if (vigente && res.ok) setRespaldos(res.data);
    });
    return () => {
      vigente = false;
    };
  }, [versionRespaldos]);

  const generarRespaldo = async () => {
    setGenerando(true);
    const res = await descargarArchivo('/respaldos', 'POST');
    setGenerando(false);
    setVersionRespaldos((v) => v + 1);
    if (!res.ok) {
      avisar('err', `El respaldo falló: ${res.error}`);
      return;
    }
    const url = URL.createObjectURL(res.data);
    const a = document.createElement('a');
    a.href = url;
    a.download = `respaldo_trazabilidad_${new Date().toISOString().substring(0, 19).replace(/[-:T]/g, '')}.json`;
    a.click();
    URL.revokeObjectURL(url);
    avisar('ok', 'Respaldo generado y descargado. Guarde el archivo en un lugar seguro.');
  };
  const ultimoExitoso = respaldos.find((r) => r.exitoso === true);

  return (
    <div className="station-container">
      {/* HEADER INDUSTRIAL */}
      <div className="station-header">
        <div className="station-header-left">
          <div className="station-deco-sq">SYS</div>
          <div className="station-title-box">
            <span className="station-badge-code">Administración · Configuración del Sistema</span>
            <h1 className="station-title">Configuración, Catálogos y Parámetros</h1>
            <span className="station-subtitle">
              Administración de los 9 roles oficiales, aviso de mantenimiento y bitácora técnica
            </span>
          </div>
        </div>
        <div className="station-header-right">
          <button
            onClick={() => void toggleMantenimiento()}
            className={`btn ${modoMantenimiento ? 'btn-danger' : 'btn-yellow'}`}
          >
            {modoMantenimiento ? 'DESACTIVAR MANTENIMIENTO' : 'ACTIVAR MODO MANTENIMIENTO'}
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
            [{mensaje.tipo === 'ok' ? 'LISTO' : 'ERROR'}] {mensaje.texto}
          </div>
        )}

        {/* SUBNAVEGACIÓN DE PESTAÑAS (6 VISTAS DEL MÓDULO SISTEMAS EN PDF) */}
        <div style={{ display: 'flex', gap: '0.5rem', borderBottom: '2px solid var(--border-default)', paddingBottom: '0.5rem', flexWrap: 'wrap' }}>
          {[
            { id: 'dashboard', label: '1. Monitoreo del sistema' },
            { id: 'usuarios', label: '2. Gestión de Usuarios' },
            { id: 'catalogos', label: '3. Catálogos Maestros' },
            { id: 'parametros', label: '4. Configuración Parámetros' },
            { id: 'bitacora', label: '5. Bitácora / Auditoría' },
            { id: 'respaldos', label: '6. Respaldos Manual' },
          ].map((tab) => (
            <button
              key={tab.id}
              onClick={() => setPestaña(tab.id as TabSistema)}
              className={`btn ${pestaña === tab.id ? 'btn-yellow' : 'btn-dark'}`}
              style={{ height: '2.4rem', fontSize: '0.75rem' }}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* MONITOREO: datos reales del servidor (antes eran cifras de ejemplo) */}
        {pestaña === 'dashboard' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
            {!resumen ? (
              <div className="panel">
                <div className="panel-body" style={{ color: errorResumen ? 'var(--danger)' : 'var(--text-muted)' }}>
                  {errorResumen ?? 'Consultando el estado del servidor…'}
                </div>
              </div>
            ) : (
              <>
                <div className="kpi-row">
                  <div className="kpi-card">
                    <span className="kpi-label">SERVIDOR Y BASE DE DATOS</span>
                    <span className="kpi-value" style={{ color: 'var(--ok)' }}>{resumen.base_datos}</span>
                    <span className="kpi-delta">[Activo desde {formatoFecha(resumen.servidor_activo_desde)}]</span>
                  </div>
                  <div className="kpi-card">
                    <span className="kpi-label">USUARIOS ACTIVOS</span>
                    <span className="kpi-value">{resumen.usuarios_activos}</span>
                    <span className="kpi-delta">[{resumen.usuarios_inactivos} dados de baja]</span>
                  </div>
                  <div className="kpi-card">
                    <span className="kpi-label">MOVIMIENTOS EN BITÁCORA HOY</span>
                    <span className="kpi-value">{resumen.movimientos_bitacora_hoy}</span>
                    <span className="kpi-delta">[{resumen.autorizaciones_pendientes} autorizaciones pendientes]</span>
                  </div>
                  <div className="kpi-card">
                    <span className="kpi-label">MODO MANTENIMIENTO</span>
                    <span className="kpi-value" style={{ color: resumen.modo_mantenimiento ? 'var(--danger)' : 'var(--ok)' }}>
                      {resumen.modo_mantenimiento ? 'ACTIVO' : 'APAGADO'}
                    </span>
                    <span className="kpi-delta">[{resumen.modo_mantenimiento ? resumen.mensaje_mantenimiento : 'Operación normal'}]</span>
                  </div>
                </div>
                <div className="panel">
                  <div className="panel-header">
                    <span className="panel-title">ÚLTIMO RESPALDO</span>
                    <span className={`badge ${resumen.ultimo_respaldo?.exitoso ? 'badge-ok' : 'badge-danger'}`}>
                      {resumen.ultimo_respaldo ? (resumen.ultimo_respaldo.exitoso ? 'EXITOSO' : 'FALLIDO') : 'SIN RESPALDOS'}
                    </span>
                  </div>
                  <div className="panel-body" style={{ fontSize: '0.85rem' }}>
                    {resumen.ultimo_respaldo
                      ? `${formatoFecha(resumen.ultimo_respaldo.fecha_hora)} · ${resumen.ultimo_respaldo.usuario_login ?? ''} · ${resumen.ultimo_respaldo.archivo_respaldo ?? ''}`
                      : 'Todavía no se ha generado ningún respaldo.'}
                  </div>
                </div>
              </>
            )}
          </div>
        )}

        {/* USUARIOS (RF-32): datos reales de la BD */}
        {pestaña === 'usuarios' && (
          <div className="panel">
            <div className="panel-header">
              <span className="panel-title">CONTROL DE ACCESOS (USUARIOS DEL SISTEMA)</span>
              <span className="badge badge-accent">{usuarios.length} USUARIOS</span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.75rem', padding: '0.75rem 1rem', borderBottom: '1px solid var(--border-default)', background: 'var(--bg-surface-elevated)' }}>
              <input
                type="text"
                placeholder="Buscar nómina, nombre o usuario..."
                className="form-input"
                style={{ maxWidth: '320px', height: '2.1rem', fontSize: '0.8rem' }}
                value={busquedaUsuario}
                onChange={(e) => setBusquedaUsuario(e.target.value)}
              />
              <button type="button" onClick={() => abrirModalUsuario()} className="btn btn-yellow" style={{ height: '2.1rem', fontSize: '0.75rem' }}>
                + NUEVO USUARIO
              </button>
            </div>
            <div className="panel-body" style={{ padding: 0 }}>
              <div className="table-container">
                <table className="tech-table">
                  <thead>
                    <tr>
                      <th>NÓMINA</th>
                      <th>NOMBRE COMPLETO</th>
                      <th>LOGIN USUARIO</th>
                      <th>ROL (PERMISOS)</th>
                      <th>ESTADO</th>
                      <th>ACCIONES</th>
                    </tr>
                  </thead>
                  <tbody>
                    {usuariosFiltrados.map((u) => (
                      <tr key={u.id}>
                        <td style={{ fontFamily: 'var(--font-mono)', fontWeight: 700 }}>{u.nomina}</td>
                        <td style={{ fontWeight: 700 }}>{u.nombre_completo}</td>
                        <td style={{ fontFamily: 'var(--font-mono)' }}>{u.usuario_login}</td>
                        <td>
                          <span className="badge badge-accent">[ROL {u.id_rol}] {NOMBRES_ROLES[u.id_rol]}</span>
                        </td>
                        <td>
                          <span className={`badge ${u.activo ? 'badge-ok' : 'badge-danger'}`}>{u.activo ? 'ACTIVO' : 'BAJA'}</span>
                        </td>
                        <td>
                          <div style={{ display: 'flex', gap: '0.4rem' }}>
                            <button type="button" onClick={() => abrirModalUsuario(u)} className="btn btn-outline" style={{ height: '1.8rem', padding: '0 0.65rem', fontSize: '0.68rem' }}>
                              EDITAR
                            </button>
                            <button
                              type="button"
                              onClick={() => void cambiarEstadoUsuario(u)}
                              className={`btn ${u.activo ? 'btn-danger' : 'btn-outline'}`}
                              style={{ height: '1.8rem', padding: '0 0.65rem', fontSize: '0.68rem' }}
                            >
                              {u.activo ? 'DAR DE BAJA' : 'REACTIVAR'}
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* PARÁMETROS (RF-32): los de la BD; la capacidad por caja se edita en Catálogos > Modelos */}
        {pestaña === 'parametros' && (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: '1.5rem' }}>
            <div className="panel">
              <div className="panel-header">
                <span className="panel-title">CONFIGURACIÓN DE MODO MANTENIMIENTO</span>
                <span className={`badge ${modoMantenimiento ? 'badge-danger' : 'badge-ok'}`}>{modoMantenimiento ? 'EN MANTENIMIENTO' : 'OPERATIVO'}</span>
              </div>
              <div className="panel-body">
                <form onSubmit={handleGuardarParametros} style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
                  <div className="form-group">
                    <label className="form-label">MENSAJE VISIBLE EN ENCABEZADO</label>
                    <input type="text" className="form-input" value={nuevoMensajeMantenimiento} onChange={(e) => setNuevoMensajeMantenimiento(e.target.value)} />
                  </div>
                  <button type="submit" className="btn btn-yellow">GUARDAR MENSAJE</button>
                </form>
                <p style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '1rem' }}>
                  Las piezas por caja de cada modelo y las reglas de empaque de cada cliente se configuran en <strong>Catálogos</strong>.
                </p>
              </div>
            </div>

            <div className="panel">
              <div className="panel-header">
                <span className="panel-title">PARÁMETROS DEL SISTEMA</span>
                <span className="badge badge-accent">{parametros.length} PARÁMETROS</span>
              </div>
              <div className="panel-body" style={{ padding: 0 }}>
                <table className="tech-table">
                  <thead>
                    <tr>
                      <th>CLAVE</th>
                      <th>DESCRIPCIÓN</th>
                      <th>VALOR</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {parametros.map((p) => (
                      <tr key={String(p.id)}>
                        <td style={{ fontFamily: 'var(--font-mono)', fontSize: '0.72rem' }}>{String(p.clave)}</td>
                        <td style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>{String(p.descripcion ?? '')}</td>
                        <td>
                          <input
                            className="form-input"
                            style={{ height: '1.9rem', fontSize: '0.8rem' }}
                            value={valoresParam[Number(p.id)] ?? String(p.valor)}
                            onChange={(e) => setValoresParam((prev) => ({ ...prev, [Number(p.id)]: e.target.value }))}
                          />
                        </td>
                        <td>
                          <button type="button" onClick={() => void guardarParametro(p)} className="btn btn-outline" style={{ height: '1.8rem', fontSize: '0.65rem' }}>
                            GUARDAR
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* CATÁLOGOS (RF-32): alta, edición y desactivación con la API */}
        {pestaña === 'catalogos' && (
          <div className="panel">
            <div className="panel-header">
              <span className="panel-title">CATÁLOGOS GLOBALES (DATOS MAESTROS)</span>
              <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
                {(
                  [
                    { id: 'modelos', label: 'MODELOS (PIEZAS POR CAJA)' },
                    { id: 'colores', label: 'COLORES' },
                    { id: 'clientes', label: 'CLIENTES (REGLAS DE EMPAQUE)' },
                    { id: 'defectos', label: 'DEFECTOS' },
                  ] as const
                ).map((sub) => (
                  <button
                    key={sub.id}
                    type="button"
                    onClick={() => setSubTabCatalogo(sub.id)}
                    className={`btn ${subTabCatalogo === sub.id ? 'btn-yellow' : 'btn-outline'}`}
                    style={{ height: '1.9rem', fontSize: '0.68rem', padding: '0 0.65rem' }}
                  >
                    {sub.label}
                  </button>
                ))}
                <button type="button" onClick={() => abrirModalCatalogo()} className="btn btn-yellow" style={{ height: '1.9rem', fontSize: '0.68rem' }}>
                  + AGREGAR
                </button>
              </div>
            </div>
            <div className="panel-body" style={{ padding: 0 }}>
              <div className="table-container">
                <table className="tech-table">
                  <thead>
                    <tr>
                      <th>ID</th>
                      {CAMPOS_CATALOGO[subTabCatalogo].map((c) => (
                        <th key={c.campo}>{c.etiqueta}</th>
                      ))}
                      <th>ESTADO</th>
                      <th>ACCIONES</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filasCatalogo.map((fila) => {
                      const activo = fila.activo !== false;
                      return (
                        <tr key={String(fila.id)} style={{ opacity: activo ? 1 : 0.55 }}>
                          <td style={{ fontFamily: 'var(--font-mono)' }}>{String(fila.id)}</td>
                          {CAMPOS_CATALOGO[subTabCatalogo].map((c) => (
                            <td key={c.campo} style={{ fontSize: '0.78rem' }}>
                              {c.tipo === 'si_no' ? (fila[c.campo] ? 'Sí' : 'No') : String(fila[c.campo] ?? '—')}
                            </td>
                          ))}
                          <td>
                            <span className={`badge ${activo ? 'badge-ok' : 'badge-danger'}`}>{activo ? 'ACTIVO' : 'INACTIVO'}</span>
                          </td>
                          <td>
                            <div style={{ display: 'flex', gap: '0.4rem' }}>
                              <button type="button" onClick={() => abrirModalCatalogo(fila)} className="btn btn-outline" style={{ height: '1.8rem', padding: '0 0.6rem', fontSize: '0.65rem' }}>
                                EDITAR
                              </button>
                              <button
                                type="button"
                                onClick={() => void cambiarEstadoCatalogo(fila)}
                                className={`btn ${activo ? 'btn-danger' : 'btn-outline'}`}
                                style={{ height: '1.8rem', padding: '0 0.6rem', fontSize: '0.65rem' }}
                              >
                                {activo ? 'DESACTIVAR' : 'REACTIVAR'}
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* BITÁCORA (RF-30 / DOC-06): solo lectura, filtros y paginación en el servidor */}
        {pestaña === 'bitacora' && (
          <div className="panel">
            <div className="panel-header">
              <span className="panel-title">HISTORIAL DE MOVIMIENTOS (BITÁCORA DE AUDITORÍA)</span>
              <span className="badge badge-accent">{bitacora.total} EVENTOS</span>
            </div>
            <div style={{ display: 'flex', gap: '0.75rem', padding: '0.75rem 1rem', borderBottom: '1px solid var(--border-default)', background: 'var(--bg-surface-elevated)', flexWrap: 'wrap', alignItems: 'end' }}>
              <label className="form-label">
                DESDE
                <input type="date" className="form-input" style={{ height: '2rem' }} value={filtrosBit.fecha_desde} onChange={(e) => cambiarFiltroBit('fecha_desde', e.target.value)} />
              </label>
              <label className="form-label">
                HASTA
                <input type="date" className="form-input" style={{ height: '2rem' }} value={filtrosBit.fecha_hasta} onChange={(e) => cambiarFiltroBit('fecha_hasta', e.target.value)} />
              </label>
              <label className="form-label">
                MÓDULO
                <select className="form-select" style={{ height: '2rem' }} value={filtrosBit.modulo} onChange={(e) => cambiarFiltroBit('modulo', e.target.value)}>
                  <option value="">Todos</option>
                  {bitacora.modulos.map((m) => (
                    <option key={m} value={m}>{m}</option>
                  ))}
                </select>
              </label>
              <label className="form-label">
                BUSCAR
                <input type="text" className="form-input" style={{ height: '2rem' }} placeholder="acción o motivo" value={filtrosBit.texto} onChange={(e) => cambiarFiltroBit('texto', e.target.value)} />
              </label>
              <button
                type="button"
                onClick={() => {
                  setFiltrosBit({ fecha_desde: '', fecha_hasta: '', modulo: '', texto: '' });
                  setPaginaBit(1);
                }}
                className="btn btn-outline"
                style={{ height: '2rem', fontSize: '0.72rem' }}
              >
                LIMPIAR FILTROS
              </button>
            </div>
            <div className="panel-body" style={{ padding: 0 }}>
              <div className="table-container">
                <table className="tech-table">
                  <thead>
                    <tr>
                      <th>FECHA Y HORA</th>
                      <th>USUARIO</th>
                      <th>MÓDULO</th>
                      <th>ACCIÓN</th>
                      <th>ANTES</th>
                      <th>DESPUÉS</th>
                      <th>MOTIVO</th>
                    </tr>
                  </thead>
                  <tbody>
                    {bitacora.filas.map((b) => {
                      const cambio = formatearCambio(b.valor_anterior, b.valor_nuevo);
                      return (
                      <tr key={String(b.id)}>
                        <td style={{ fontFamily: 'var(--font-mono)' }}>{formatoFecha(b.fecha_hora)}</td>
                        <td style={{ fontWeight: 600 }}>{String(b.nombre_completo ?? '')}</td>
                        <td>
                          <span className="badge badge-dark">{String(b.modulo)}</span>
                        </td>
                        <td style={{ fontFamily: 'var(--font-mono)' }}>{String(b.accion)}</td>
                        {/* RF-30: antes y después legibles (la BD los guarda como JSON) */}
                        <td style={{ fontSize: '0.72rem', maxWidth: '240px' }}>{cambio.antes}</td>
                        <td style={{ fontSize: '0.72rem', maxWidth: '240px' }}>{cambio.despues}</td>
                        <td style={{ color: 'var(--text-muted)' }}>{String(b.motivo ?? '--')}</td>
                      </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '0.6rem 1rem', fontSize: '0.75rem', fontFamily: 'var(--font-mono)', borderTop: '1px solid var(--border-default)', background: 'var(--bg-surface-elevated)' }}>
                <span>Solo lectura: la base de datos rechaza cualquier cambio o borrado</span>
                <span style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                  <button type="button" disabled={paginaBit <= 1} onClick={() => setPaginaBit((n) => n - 1)} className="btn btn-outline" style={{ height: '1.8rem' }}>
                    ANTERIOR
                  </button>
                  Página {paginaBit} de {totalPaginasBit}
                  <button type="button" disabled={paginaBit >= totalPaginasBit} onClick={() => setPaginaBit((n) => n + 1)} className="btn btn-outline" style={{ height: '1.8rem' }}>
                    SIGUIENTE
                  </button>
                </span>
              </div>
            </div>
          </div>
        )}

        {/* RESPALDOS (DOC-07 / D6): archivo descargable y registro real en respaldos_log */}
        {pestaña === 'respaldos' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '1.5rem' }}>
              <div className="panel">
                <div className="panel-header">
                  <span className="panel-title">ÚLTIMO RESPALDO EXITOSO</span>
                  <span className="badge badge-ok">RESPALDO CORRECTO</span>
                </div>
                <div className="panel-body" style={{ textAlign: 'center', padding: '1.5rem' }}>
                  <div style={{ fontSize: '1.35rem', fontWeight: 800, fontFamily: 'var(--font-mono)' }}>{ultimoExitoso ? formatoFecha(ultimoExitoso.fecha_hora) : '--'}</div>
                  <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)', marginTop: '0.35rem' }}>
                    hecho por: {ultimoExitoso ? String(ultimoExitoso.usuario_login ?? ultimoExitoso.nombre_completo) : '--'}
                  </div>
                </div>
              </div>

              <div className="panel">
                <div className="panel-header">
                  <span className="panel-title">GENERAR NUEVO RESPALDO</span>
                  <span className="badge badge-accent">RESPALDO MANUAL</span>
                </div>
                <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '0.75rem', padding: '1.5rem' }}>
                  <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)', textAlign: 'center' }}>
                    Se descarga un archivo con las tablas de trazabilidad (órdenes, producción, calidad, empaque, embarques, cierres y bitácora). El servidor no guarda copia.
                  </span>
                  <button type="button" disabled={generando} onClick={() => void generarRespaldo()} className="btn btn-yellow">
                    {generando ? 'GENERANDO…' : 'GENERAR Y DESCARGAR RESPALDO'}
                  </button>
                </div>
              </div>
            </div>

            <div className="panel">
              <div className="panel-header">
                <span className="panel-title">HISTORIAL DE RESPALDOS MANUALES</span>
                <span className="badge badge-info">{respaldos.length} REGISTROS</span>
              </div>
              <div className="panel-body" style={{ padding: 0 }}>
                <table className="tech-table">
                  <thead>
                    <tr>
                      <th>FECHA Y HORA</th>
                      <th>USUARIO</th>
                      <th>ARCHIVO</th>
                      <th>RESULTADO</th>
                    </tr>
                  </thead>
                  <tbody>
                    {respaldos.map((r) => (
                      <tr key={String(r.id)}>
                        <td style={{ fontFamily: 'var(--font-mono)' }}>{formatoFecha(r.fecha_hora)}</td>
                        <td style={{ fontFamily: 'var(--font-mono)' }}>{String(r.usuario_login ?? r.nombre_completo ?? '')}</td>
                        <td style={{ fontFamily: 'var(--font-mono)', fontSize: '0.72rem' }}>{String(r.archivo_respaldo ?? '—')}</td>
                        <td>
                          <span className={`badge ${r.exitoso ? 'badge-ok' : 'badge-danger'}`}>{r.exitoso ? 'EXITOSO' : 'FALLIDO'}</span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* MODAL USUARIO */}
      {modalUsuario && (
        <div className="modal-overlay">
          <div className="modal-content">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
              <span className="station-title" style={{ fontSize: '1.1rem' }}>
                {usuarioEditando ? `EDITAR USUARIO · ${usuarioEditando.nomina}` : 'NUEVO USUARIO'}
              </span>
              <button onClick={() => setModalUsuario(false)} className="btn btn-outline" style={{ height: '2rem' }}>
                CERRAR
              </button>
            </div>
            <form onSubmit={guardarUsuarioModal} style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
              {modalUsuarioError && (
                <div
                  style={{
                    padding: '0.65rem 0.9rem',
                    background: 'var(--danger-bg)',
                    color: 'var(--danger)',
                    border: '1px solid var(--danger-border)',
                    fontFamily: 'var(--font-mono)',
                    fontSize: '0.78rem',
                    fontWeight: 700,
                  }}
                >
                  [ERROR] {modalUsuarioError}
                </div>
              )}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
                <div className="form-group">
                  <label className="form-label">NÓMINA (AUTO POR PUESTO)</label>
                  <input type="text" required className="form-input" value={formNomina} onChange={(e) => setFormNomina(e.target.value)} />
                </div>
                <div className="form-group">
                  <label className="form-label">LOGIN USUARIO</label>
                  <input type="text" required className="form-input" value={formLogin} onChange={(e) => setFormLogin(e.target.value)} />
                </div>
              </div>
              <div className="form-group">
                <label className="form-label">NOMBRE COMPLETO</label>
                <input type="text" required className="form-input" value={formNombre} onChange={(e) => setFormNombre(e.target.value)} />
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
                <div className="form-group">
                  <label className="form-label">ROL (PERMISOS)</label>
                  <select
                    className="form-select"
                    value={formRol}
                    onChange={(e) => {
                      const nuevoRol = Number(e.target.value);
                      setFormRol(nuevoRol);
                      if (!usuarioEditando) {
                        setFormNomina(generarNominaPorRol(nuevoRol, usuarios));
                      }
                    }}
                  >
                    {Object.entries(NOMBRES_ROLES).map(([id, name]) => (
                      <option key={id} value={id}>{name}</option>
                    ))}
                  </select>
                </div>
                <div className="form-group">
                  <label className="form-label">{usuarioEditando ? 'NUEVA CONTRASEÑA (OPCIONAL)' : 'CONTRASEÑA (MÍNIMO 6)'}</label>
                  <input
                    type="password"
                    required={!usuarioEditando}
                    minLength={6}
                    autoComplete="new-password"
                    className="form-input"
                    value={formContrasena}
                    onChange={(e) => setFormContrasena(e.target.value)}
                  />
                </div>
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.75rem' }}>
                <button type="button" onClick={() => setModalUsuario(false)} className="btn btn-outline">CANCELAR</button>
                <button type="submit" disabled={guardandoUsuario} className="btn btn-yellow">
                  {guardandoUsuario ? 'GUARDANDO…' : 'GUARDAR'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL CATÁLOGO */}
      {modalCatalogo && (
        <div className="modal-overlay">
          <div className="modal-content">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
              <span className="station-title" style={{ fontSize: '1.1rem' }}>
                {registroEditando ? 'EDITAR' : 'AGREGAR'} · {subTabCatalogo.toUpperCase()}
              </span>
              <button onClick={() => setModalCatalogo(false)} className="btn btn-outline" style={{ height: '2rem' }}>
                CERRAR
              </button>
            </div>
            <form onSubmit={guardarCatalogoModal} style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
              {CAMPOS_CATALOGO[subTabCatalogo].map((c) => (
                <div key={c.campo} className="form-group">
                  <label className="form-label">{c.etiqueta}</label>
                  {c.tipo === 'si_no' ? (
                    <select
                      className="form-select"
                      value={formCatalogo[c.campo] ? 'si' : 'no'}
                      onChange={(e) => setFormCatalogo((prev) => ({ ...prev, [c.campo]: e.target.value === 'si' }))}
                    >
                      <option value="si">Sí</option>
                      <option value="no">No</option>
                    </select>
                  ) : c.tipo === 'opciones' ? (
                    <select
                      className="form-select"
                      value={String(formCatalogo[c.campo] ?? '')}
                      onChange={(e) => setFormCatalogo((prev) => ({ ...prev, [c.campo]: e.target.value }))}
                    >
                      {c.opciones?.map((o) => (
                        <option key={o} value={o}>{o}</option>
                      ))}
                    </select>
                  ) : (
                    <input
                      type={c.tipo === 'numero' ? 'number' : 'text'}
                      min={c.tipo === 'numero' ? 1 : undefined}
                      required={c.campo !== 'descripcion' && c.campo !== 'requisitos_empaque' && c.campo !== 'tipo_cliente'}
                      className="form-input"
                      value={String(formCatalogo[c.campo] ?? '')}
                      onChange={(e) => setFormCatalogo((prev) => ({ ...prev, [c.campo]: e.target.value }))}
                    />
                  )}
                </div>
              ))}
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.75rem' }}>
                <button type="button" onClick={() => setModalCatalogo(false)} className="btn btn-outline">CANCELAR</button>
                <button type="submit" className="btn btn-yellow">GUARDAR</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
