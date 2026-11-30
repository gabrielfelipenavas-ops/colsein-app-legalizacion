import { useState, useEffect, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { Network, ChevronDown, ChevronRight, UserPlus, ArrowUpDown, Pencil, Trash2, X, Search, Shield, Save, AlertTriangle, CheckCircle, Eye, Users } from 'lucide-react';
import { userAPI } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { ROLES, ZONAS } from './UsuariosPage';

const ADMIN_ROLES = ['administrador', 'gerente_general', 'presidente'];
// Solo estos roles dan la aprobación final (a quienes tienen debajo)
const APRUEBAN = ['gerente_ventas', 'gerente_aveva', 'presidente'];
const rolInfo = (rol) => ROLES.find(r => r.value === rol) || { label: rol, color: 'bg-slate-100 text-slate-600' };

// ── Modal para elegir una persona de una lista (con buscador) ──
function ElegirPersona({ titulo, ayuda, candidatos, onPick, onClose, opcionNinguno }) {
  const [q, setQ] = useState('');
  const lista = candidatos.filter(c => `${c.nombre} ${rolInfo(c.rol).label} ${c.zona || ''}`.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <div className="fixed inset-0 bg-black/50 z-[300] flex items-end justify-center" onClick={e => e.target === e.currentTarget && onClose()}>
      <div className="bg-white rounded-t-[20px] w-full max-w-[480px] max-h-[88vh] flex flex-col p-5 pb-8">
        <div className="flex items-center justify-between mb-1">
          <h3 className="text-base font-extrabold">{titulo}</h3>
          <button onClick={onClose} className="w-8 h-8 rounded-lg bg-slate-100 flex items-center justify-center"><X size={18} /></button>
        </div>
        {ayuda && <p className="text-[11px] text-slate-500 mb-3">{ayuda}</p>}
        <div className="relative mb-2">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input autoFocus value={q} onChange={e => setQ(e.target.value)} placeholder="Buscar por nombre, cargo o zona..." className="input-field !pl-9" />
        </div>
        <div className="flex-1 min-h-0 overflow-auto space-y-1.5">
          {opcionNinguno && (
            <button onClick={() => onPick(null)} className="w-full text-left px-3 py-2.5 rounded-xl border border-dashed border-slate-300 hover:bg-slate-50">
              <p className="text-xs font-bold text-slate-600">{opcionNinguno}</p>
            </button>
          )}
          {lista.map(c => {
            const ri = rolInfo(c.rol);
            return (
              <button key={c.id} onClick={() => onPick(c)} className="w-full text-left px-3 py-2.5 rounded-xl border border-slate-200 hover:bg-colsein-50 hover:border-colsein-300">
                <p className="text-xs font-bold text-slate-800">{c.nombre}</p>
                <p className="mt-0.5 flex items-center gap-1.5 flex-wrap">
                  <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${ri.color}`}>{ri.label}</span>
                  {c.zona && <span className="text-[10px] text-slate-500">{c.zona}</span>}
                  {c.jefeNombre && <span className="text-[10px] text-slate-400">· hoy bajo {c.jefeNombre}</span>}
                </p>
              </button>
            );
          })}
          {lista.length === 0 && <p className="text-center text-xs text-slate-400 py-6">No hay personas que coincidan.</p>}
        </div>
      </div>
    </div>
  );
}

// ── Modal para modificar los datos de un usuario ──
function EditarUsuario({ usuario, onClose, onSaved }) {
  const [form, setForm] = useState({
    nombre: usuario.nombre || '', cedula: usuario.cedula || '', email: usuario.email || '',
    rol: usuario.rol, zona: usuario.zona || '', activo: !!usuario.activo, password: '',
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const u = (k, v) => setForm(f => ({ ...f, [k]: v }));

  const guardar = async () => {
    if (!form.nombre.trim() || !form.cedula.trim() || !form.email.trim()) { setError('Nombre, cédula y correo son obligatorios'); return; }
    if (form.password && form.password.length < 8) { setError('La contraseña nueva debe tener al menos 8 caracteres'); return; }
    setSaving(true); setError('');
    try {
      const payload = { ...form };
      if (!payload.password) delete payload.password;
      const { data } = await userAPI.update(usuario.id, payload);
      if (data?.email_credenciales_enviado === false) {
        alert('Se guardó, pero NO se pudo enviar el correo con la nueva contraseña. Compártela manualmente.');
      }
      onSaved();
    } catch (err) {
      setError(err.response?.data?.error || 'No se pudo guardar');
    }
    setSaving(false);
  };

  return (
    <div className="fixed inset-0 bg-black/50 z-[300] flex items-end justify-center" onClick={e => e.target === e.currentTarget && onClose()}>
      <div className="bg-white rounded-t-[20px] w-full max-w-[480px] max-h-[92vh] overflow-auto p-5 pb-8">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-base font-extrabold flex items-center gap-2"><Pencil size={16} className="text-colsein-500" /> Modificar usuario</h3>
          <button onClick={onClose} className="w-8 h-8 rounded-lg bg-slate-100 flex items-center justify-center"><X size={18} /></button>
        </div>
        {error && <p className="mb-3 p-2.5 bg-red-50 border border-red-200 rounded-xl text-xs font-semibold text-red-600">{error}</p>}
        <div className="space-y-3">
          <div>
            <label className="label-field">Nombre completo</label>
            <input value={form.nombre} onChange={e => u('nombre', e.target.value)} className="input-field" />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="label-field">Cédula</label>
              <input value={form.cedula} onChange={e => u('cedula', e.target.value)} className="input-field" />
            </div>
            <div>
              <label className="label-field">Zona</label>
              <select value={form.zona} onChange={e => u('zona', e.target.value)} className="input-field">
                <option value="">Sin zona</option>
                {ZONAS.map(z => <option key={z} value={z}>{z}</option>)}
              </select>
            </div>
          </div>
          <div>
            <label className="label-field">Correo (con el que inicia sesión)</label>
            <input type="email" value={form.email} onChange={e => u('email', e.target.value)} autoCapitalize="none" className="input-field" />
          </div>
          <div>
            <label className="label-field">Cargo / rol</label>
            <select value={form.rol} onChange={e => u('rol', e.target.value)} className="input-field">
              {ROLES.map(r => <option key={r.value} value={r.value}>{r.label}</option>)}
            </select>
          </div>
          <div>
            <label className="label-field">Nueva contraseña (opcional)</label>
            <input type="text" value={form.password} onChange={e => u('password', e.target.value)} placeholder="Déjalo vacío para no cambiarla" autoCapitalize="none" className="input-field" />
          </div>
          <label className="flex items-center gap-2 cursor-pointer">
            <input type="checkbox" checked={form.activo} onChange={e => u('activo', e.target.checked)} className="w-4 h-4 accent-emerald-500" />
            <span className="text-xs font-semibold text-slate-700">Usuario activo (puede entrar a la app)</span>
          </label>
        </div>
        <div className="flex gap-2 mt-5">
          <button onClick={onClose} className="btn-outline flex-1">Cancelar</button>
          <button onClick={guardar} disabled={saving} className="btn-primary flex-1 !bg-emerald-500 hover:!bg-emerald-600">
            <Save size={15} /> {saving ? 'Guardando...' : 'Guardar'}
          </button>
        </div>
      </div>
    </div>
  );
}

export default function OrganigramaPage() {
  const { user } = useAuth();
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [cerrados, setCerrados] = useState({});      // nodos plegados
  const [verInactivos, setVerInactivos] = useState(false);
  const [accion, setAccion] = useState(null);         // { tipo: 'jefe' | 'agregar' | 'editar', usuario }
  const [aviso, setAviso] = useState('');
  const esAdmin = ADMIN_ROLES.includes(user?.rol);

  const load = async () => {
    try {
      const { data } = await userAPI.list();
      setUsers(data);
    } catch { /* se muestra vacío */ }
    setLoading(false);
  };
  useEffect(() => { if (esAdmin) load(); }, [esAdmin]);

  // ── Árbol: hijos de cada persona según su jefe directo ──
  const { porId, hijos, raices, descendientes } = useMemo(() => {
    const visibles = users.filter(u => verInactivos || u.activo);
    const porId = new Map(users.map(u => [u.id, u]));
    const ids = new Set(visibles.map(u => u.id));
    const jefeDe = (u) => u.jefe_id || u.lider_regional_id || null; // lider_regional_id: dato anterior al organigrama
    const hijos = new Map();
    const raices = [];
    const orden = (a, b) => a.nombre.localeCompare(b.nombre, 'es');
    for (const u of visibles) {
      const j = jefeDe(u);
      if (j && j !== u.id && ids.has(j)) {
        if (!hijos.has(j)) hijos.set(j, []);
        hijos.get(j).push(u);
      } else raices.push(u);
    }
    hijos.forEach(l => l.sort(orden));
    raices.sort(orden);
    // Todos los que están debajo de alguien (para contar y para evitar ciclos)
    const descendientes = (id, acc = new Set()) => {
      for (const h of (hijos.get(id) || [])) {
        if (!acc.has(h.id)) { acc.add(h.id); descendientes(h.id, acc); }
      }
      return acc;
    };
    return { porId, hijos, raices, descendientes };
  }, [users, verInactivos]);

  const cima = raices.filter(u => u.rol === 'presidente');
  const sinJefe = raices.filter(u => u.rol !== 'presidente');

  const mostrar = (msg) => { setAviso(msg); setTimeout(() => setAviso(''), 5000); };

  const ponerJefe = async (persona, jefe) => {
    try {
      await userAPI.setJefe(persona.id, jefe ? jefe.id : null);
      setAccion(null);
      await load();
      mostrar(jefe ? `${persona.nombre} ahora está debajo de ${jefe.nombre}.` : `${persona.nombre} quedó sin jefe asignado.`);
    } catch (err) {
      alert(err.response?.data?.error || 'No se pudo mover en el organigrama');
    }
  };

  const borrar = async (persona) => {
    const aCargo = (hijos.get(persona.id) || []).length;
    const jefe = porId.get(persona.jefe_id);
    const msg = `¿Borrar a ${persona.nombre}?`
      + (aCargo ? `\n\nLas ${aCargo} persona(s) que dependen directamente de él/ella pasarán a depender de ${jefe ? jefe.nombre : 'nadie (quedarán sin jefe)'}.` : '')
      + '\n\nSi tiene documentos registrados no se elimina: queda desactivado para conservarlos.';
    if (!confirm(msg)) return;
    try {
      const { data } = await userAPI.remove(persona.id);
      await load();
      alert(data.mensaje);
    } catch (err) {
      alert(err.response?.data?.error || 'No se pudo borrar el usuario');
    }
  };

  if (!esAdmin) {
    return (
      <div className="px-5 py-20 text-center">
        <Shield size={40} className="mx-auto text-slate-300 mb-3" />
        <p className="text-sm font-semibold text-slate-500">Solo administración, gerencia general y presidencia pueden ajustar el organigrama</p>
      </div>
    );
  }

  // ── Una persona del árbol (y, debajo, su equipo) ──
  const Nodo = ({ persona, nivel }) => {
    const ri = rolInfo(persona.rol);
    const equipo = hijos.get(persona.id) || [];
    const total = descendientes(persona.id).size;
    const abierto = !cerrados[persona.id];
    return (
      <div className={nivel > 0 ? 'ml-3 pl-3 border-l-2 border-slate-200' : ''}>
        <div className={`rounded-xl border p-2.5 mb-1.5 ${persona.activo ? 'bg-white border-slate-200' : 'bg-slate-50 border-slate-200 opacity-60'}`}>
          <div className="flex items-start gap-1.5">
            <button onClick={() => equipo.length && setCerrados(c => ({ ...c, [persona.id]: abierto }))}
              className={`mt-0.5 w-5 h-5 shrink-0 flex items-center justify-center rounded ${equipo.length ? 'text-slate-500 hover:bg-slate-100' : 'text-transparent'}`}>
              {abierto ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
            </button>
            <div className="flex-1 min-w-0">
              <p className="text-xs font-bold text-slate-800 truncate">{persona.nombre}</p>
              <p className="mt-0.5 flex items-center gap-1 flex-wrap">
                <span className={`text-[9px] font-semibold px-1.5 py-0.5 rounded-full ${ri.color}`}>{ri.label}</span>
                {persona.zona && <span className="text-[9px] font-semibold px-1.5 py-0.5 rounded-full bg-slate-100 text-slate-600">{persona.zona}</span>}
                {APRUEBAN.includes(persona.rol) && <span className="text-[9px] font-bold text-emerald-700 flex items-center gap-0.5"><CheckCircle size={10} /> Aprueba</span>}
                {persona.rol === 'lider_regional' && <span className="text-[9px] font-bold text-violet-700 flex items-center gap-0.5"><Eye size={10} /> Revisa</span>}
                {!persona.activo && <span className="text-[9px] font-bold text-red-600">Inactivo</span>}
              </p>
              {total > 0 && <p className="text-[10px] text-slate-400 mt-0.5 flex items-center gap-1"><Users size={10} /> {total} persona{total !== 1 ? 's' : ''} a su cargo</p>}
            </div>
          </div>
          <div className="flex gap-1 mt-2 pl-6">
            <button onClick={() => setAccion({ tipo: 'agregar', usuario: persona })} title="Poner a alguien debajo de esta persona"
              className="flex-1 py-1.5 rounded-lg bg-colsein-50 text-colsein-600 text-[10px] font-bold flex items-center justify-center gap-1 hover:bg-colsein-100">
              <UserPlus size={11} /> Agregar debajo
            </button>
            <button onClick={() => setAccion({ tipo: 'jefe', usuario: persona })} title="Cambiar de quién depende"
              className="flex-1 py-1.5 rounded-lg bg-violet-50 text-violet-700 text-[10px] font-bold flex items-center justify-center gap-1 hover:bg-violet-100">
              <ArrowUpDown size={11} /> Cambiar jefe
            </button>
            <button onClick={() => setAccion({ tipo: 'editar', usuario: persona })} title="Modificar usuario"
              className="px-2.5 py-1.5 rounded-lg bg-amber-50 text-amber-700 hover:bg-amber-100"><Pencil size={12} /></button>
            <button onClick={() => borrar(persona)} title="Borrar usuario" disabled={persona.id === user?.id}
              className="px-2.5 py-1.5 rounded-lg bg-red-50 text-red-600 hover:bg-red-100 disabled:opacity-30"><Trash2 size={12} /></button>
          </div>
        </div>
        {abierto && equipo.map(h => <Nodo key={h.id} persona={h} nivel={nivel + 1} />)}
      </div>
    );
  };

  // Candidatos para cada acción (nunca se permite crear un ciclo)
  let modal = null;
  if (accion?.tipo === 'jefe') {
    const p = accion.usuario;
    const debajo = descendientes(p.id);
    const candidatos = users.filter(c => c.activo && c.id !== p.id && !debajo.has(c.id));
    modal = (
      <ElegirPersona
        titulo={`¿De quién depende ${p.nombre}?`}
        ayuda="Elige a su jefe directo. No aparecen las personas que hoy están debajo de él/ella."
        candidatos={candidatos}
        opcionNinguno={p.rol === 'presidente' ? 'Nadie (está en la cima)' : 'Sin jefe asignado'}
        onPick={(jefe) => ponerJefe(p, jefe)}
        onClose={() => setAccion(null)}
      />
    );
  } else if (accion?.tipo === 'agregar') {
    const p = accion.usuario;
    // No puede quedar debajo de p alguien que esté POR ENCIMA de p
    const arriba = new Set();
    let actual = p;
    while (actual && (actual.jefe_id || actual.lider_regional_id) && !arriba.has(actual.id)) {
      arriba.add(actual.id);
      actual = porId.get(actual.jefe_id || actual.lider_regional_id);
      if (actual) arriba.add(actual.id);
    }
    const directos = new Set((hijos.get(p.id) || []).map(h => h.id));
    const candidatos = users
      .filter(c => c.activo && c.id !== p.id && !arriba.has(c.id) && !directos.has(c.id) && c.rol !== 'presidente')
      .map(c => ({ ...c, jefeNombre: porId.get(c.jefe_id || c.lider_regional_id)?.nombre }));
    modal = (
      <ElegirPersona
        titulo={`¿Quién va debajo de ${p.nombre}?`}
        ayuda="La persona que elijas pasará a depender de él/ella (con todo su equipo)."
        candidatos={candidatos}
        onPick={(persona) => ponerJefe(persona, p)}
        onClose={() => setAccion(null)}
      />
    );
  } else if (accion?.tipo === 'editar') {
    modal = <EditarUsuario usuario={accion.usuario} onClose={() => setAccion(null)} onSaved={() => { setAccion(null); load(); mostrar('Usuario actualizado.'); }} />;
  }

  return (
    <div className="px-4 pb-6">
      <div className="mb-3">
        <h2 className="text-lg font-extrabold flex items-center gap-2"><Network size={20} className="text-violet-600" /> Organigrama</h2>
        <p className="text-[11px] text-slate-500 mt-1 leading-relaxed">
          Define <strong>quién va debajo de quién</strong>. Cada jefe ve lo de todo su equipo. La aprobación final solo la dan el
          <strong> gerente de ventas</strong>, el <strong>gerente AVEVA</strong> y el <strong>presidente</strong>, y únicamente a quienes tienen debajo.
          El líder regional revisa a su equipo, pero no aprueba.
        </p>
        <div className="flex items-center justify-between mt-2">
          <Link to="/usuarios" className="text-[11px] font-bold text-colsein-600">← Usuarios (crear nuevo)</Link>
          <label className="flex items-center gap-1.5 cursor-pointer">
            <input type="checkbox" checked={verInactivos} onChange={e => setVerInactivos(e.target.checked)} className="w-3.5 h-3.5 accent-slate-500" />
            <span className="text-[11px] text-slate-500">Ver inactivos</span>
          </label>
        </div>
      </div>

      {aviso && (
        <div className="mb-3 p-2.5 bg-emerald-50 border border-emerald-200 rounded-xl text-xs font-semibold text-emerald-700 flex items-center gap-2">
          <CheckCircle size={14} /> {aviso}
        </div>
      )}

      {loading && <p className="text-center text-xs text-slate-400 py-10">Cargando...</p>}

      {!loading && cima.map(p => <Nodo key={p.id} persona={p} nivel={0} />)}

      {!loading && sinJefe.length > 0 && (
        <div className="mt-4">
          <div className="p-2.5 bg-amber-50 border border-amber-200 rounded-xl mb-2 flex gap-2 items-start">
            <AlertTriangle size={14} className="text-amber-600 mt-0.5 shrink-0" />
            <p className="text-[11px] text-amber-800 leading-relaxed">
              <strong>{sinJefe.length} persona{sinJefe.length !== 1 ? 's' : ''} sin jefe asignado.</strong> Usa "Cambiar jefe" para ubicarlas.
              Mientras tanto se aplica la regla por defecto: comercial → líder de su zona (o gerente de ventas); líder → gerente de ventas;
              desarrollador AVEVA → gerente AVEVA; los demás → presidente.
            </p>
          </div>
          {sinJefe.map(p => <Nodo key={p.id} persona={p} nivel={0} />)}
        </div>
      )}

      {!loading && users.length === 0 && <p className="text-center text-xs text-slate-400 py-10">No hay usuarios.</p>}

      {modal}
    </div>
  );
}
