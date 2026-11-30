import { useEffect, useRef, useState } from 'react';
import { Building2, Hash, CheckCircle, Sparkles, X } from 'lucide-react';
import { clientAPI } from '../services/api';

// Solo los dígitos del NIT, sin dígito de verificación (igual que el backend):
// "800.002.030-1" → "800002030".
export const nitBase = (nit) => {
  const s = String(nit || '').trim().replace(/\s/g, '');
  const sinDv = s.includes('-') ? s.slice(0, s.lastIndexOf('-')) : s;
  return sinDv.replace(/\D/g, '');
};

export const CLIENTE_VACIO = { client_id: null, nombre: '', nit: '' };

// Si el cliente no estaba guardado y tiene nombre + NIT, lo crea (primera vez).
// Devuelve el valor con client_id y `nuevo: true` si se acaba de guardar.
export async function asegurarCliente(valor) {
  if (!valor || valor.client_id || !valor.nombre?.trim() || !valor.nit?.trim()) return { ...valor, nuevo: false };
  const { data } = await clientAPI.create({ nombre: valor.nombre.trim(), nit: valor.nit.trim() });
  return { client_id: data.id, nombre: data.nombre, nit: data.nit || valor.nit.trim(), nuevo: !!data.nuevo };
}

// Buscador de clientes por NOMBRE o por NIT:
//  - Si escribes el nombre (ej. "peldar"), abajo aparece su NIT.
//  - Si escribes el NIT, arriba aparece el nombre.
//  - Si no está guardado, escribes nombre y NIT y se indica que se guardará
//    por primera vez (lo crea `asegurarCliente` al registrar la visita).
export default function ClientePicker({ value, onChange, labelNombre = 'Cliente / lugar de la visita', placeholderNombre = 'Ej: Peldar' }) {
  const v = value || CLIENTE_VACIO;
  const [sugerencias, setSugerencias] = useState([]);
  const [campoActivo, setCampoActivo] = useState(null); // 'nombre' | 'nit'
  const [buscando, setBuscando] = useState(false);
  const [buscado, setBuscado] = useState(''); // última búsqueda hecha (para el aviso de "nuevo")
  const timer = useRef(null);

  const buscar = (q, campo) => {
    clearTimeout(timer.current);
    const listo = campo === 'nit' ? nitBase(q).length >= 3 : q.trim().length >= 2;
    if (!listo) { setSugerencias([]); return; }
    timer.current = setTimeout(async () => {
      setBuscando(true);
      try {
        const { data } = await clientAPI.list({ search: q.trim(), limit: 8 });
        setSugerencias(data || []);
        setBuscado(q.trim());
        // Coincidencia exacta: se completa sola el otro campo
        const exacta = (data || []).filter((c) => campo === 'nit'
          ? nitBase(c.nit) && nitBase(c.nit) === nitBase(q)
          : c.nombre.trim().toLowerCase() === q.trim().toLowerCase());
        if (exacta.length === 1) elegir(exacta[0], false);
      } catch { setSugerencias([]); }
      setBuscando(false);
    }, 300);
  };
  useEffect(() => () => clearTimeout(timer.current), []);

  const elegir = (c, cerrar = true) => {
    onChange({ client_id: c.id, nombre: c.nombre, nit: c.nit || '' });
    if (cerrar) { setSugerencias([]); setCampoActivo(null); }
  };

  const cambiar = (campo, texto) => {
    // Al escribir se "suelta" el cliente elegido: queda como texto libre
    onChange({ ...v, client_id: null, [campo]: texto });
    setCampoActivo(campo);
    buscar(texto, campo);
  };

  const limpiar = () => { onChange(CLIENTE_VACIO); setSugerencias([]); };

  const registrado = !!v.client_id;
  const esNuevo = !registrado && v.nombre.trim() && nitBase(v.nit).length >= 5 && !buscando;
  const sinNit = !registrado && v.nombre.trim() && !v.nit.trim();

  const Lista = () => (
    <div className="absolute left-0 right-0 top-full mt-1 bg-white border border-slate-200 rounded-xl shadow-lg z-50 max-h-56 overflow-auto">
      {sugerencias.map((c) => (
        <button key={c.id} type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => elegir(c)}
          className="block w-full px-3 py-2 border-b border-slate-100 last:border-0 text-left hover:bg-slate-50">
          <p className="text-xs font-bold text-slate-800 truncate">{c.nombre}</p>
          <p className="text-[10px] text-slate-500 font-mono">{c.nit ? `NIT ${c.nit}` : 'Sin NIT registrado'}{c.ciudad ? ` · ${c.ciudad}` : ''}</p>
        </button>
      ))}
    </div>
  );

  return (
    <div className="space-y-2">
      <div className="relative">
        <label className="label-field flex items-center gap-1"><Building2 size={12} /> {labelNombre}</label>
        <div className="relative">
          <input value={v.nombre} onChange={(e) => cambiar('nombre', e.target.value)}
            onFocus={() => setCampoActivo('nombre')} onBlur={() => setTimeout(() => setCampoActivo(null), 150)}
            placeholder={placeholderNombre} className={`input-field ${registrado ? '!border-emerald-400 !bg-emerald-50/40' : ''}`} />
          {(v.nombre || v.nit) && (
            <button type="button" onClick={limpiar} className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 p-1"><X size={14} /></button>
          )}
        </div>
        {campoActivo === 'nombre' && sugerencias.length > 0 && <Lista />}
      </div>

      <div className="relative">
        <label className="label-field flex items-center gap-1"><Hash size={12} /> NIT</label>
        <input value={v.nit} onChange={(e) => cambiar('nit', e.target.value)} inputMode="numeric"
          onFocus={() => setCampoActivo('nit')} onBlur={() => setTimeout(() => setCampoActivo(null), 150)}
          placeholder="Ej: 860.000.123-4" className={`input-field font-mono ${registrado ? '!border-emerald-400 !bg-emerald-50/40' : ''}`} />
        {campoActivo === 'nit' && sugerencias.length > 0 && <Lista />}
      </div>

      {registrado && (
        <p className="text-[11px] font-semibold text-emerald-700 flex items-center gap-1">
          <CheckCircle size={12} /> Cliente registrado{v.nit ? ` · NIT ${v.nit}` : ''}
        </p>
      )}
      {esNuevo && buscado && (
        <p className="text-[11px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5 flex items-start gap-1">
          <Sparkles size={12} className="mt-0.5 shrink-0" />
          <span>Cliente nuevo: <strong>{v.nombre.trim()}</strong> (NIT {v.nit.trim()}) se guardará <strong>por primera vez</strong> al registrar la visita.</span>
        </p>
      )}
      {sinNit && (
        <p className="text-[10px] text-slate-500">Si es un cliente, busca por nombre o escribe su NIT para guardarlo.</p>
      )}
    </div>
  );
}
