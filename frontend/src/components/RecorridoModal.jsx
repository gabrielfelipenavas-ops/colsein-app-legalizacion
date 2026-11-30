import { useState, useRef, useEffect, useCallback } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { X, Car, Bike, MapPin, Navigation, Flag, CheckCircle, Trash2, Undo2, AlertTriangle, Home, Radio, Sparkles, Square } from 'lucide-react';
import { tripAPI } from '../services/api';
import { fmt, fmtNum, TARIFAS } from '../utils/helpers';
import ClientePicker, { CLIENTE_VACIO, asegurarCliente } from './ClientePicker';

// ── Ubicación del celular ──
// El navegador combina automáticamente GPS, redes wifi cercanas y las antenas
// de la red celular (triangulación). Una página web NO puede leer las antenas
// directamente: le pide la posición al sistema y este usa lo que tenga.
//  1) Primero se pide alta precisión (GPS).
//  2) Si el GPS no responde (dentro de un edificio, sin señal), se pide la
//     posición "de red" (wifi / red celular), menos precisa pero disponible.
function pedirPosicion(altaPrecision, timeout) {
  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy, ts: pos.timestamp || Date.now() }),
      reject,
      { enableHighAccuracy: altaPrecision, timeout, maximumAge: altaPrecision ? 0 : 60000 }
    );
  });
}

async function getPosition() {
  if (!navigator.geolocation) throw new Error('Tu dispositivo o navegador no permite obtener la ubicación.');
  try {
    return await pedirPosicion(true, 12000);
  } catch (err) {
    if (err.code === 1) throw new Error('Permiso de ubicación denegado. Actívalo en el navegador para registrar tu posición.');
    try {
      // Respaldo: ubicación por wifi / red celular
      return await pedirPosicion(false, 20000);
    } catch (err2) {
      if (err2.code === 1) throw new Error('Permiso de ubicación denegado. Actívalo en el navegador para registrar tu posición.');
      throw new Error('No se pudo obtener tu ubicación (ni por GPS ni por la red celular). Verifica que la ubicación esté activa e intenta de nuevo.');
    }
  }
}

// De dónde viene (aprox.) la posición según su precisión en metros
export function fuenteUbicacion(acc) {
  if (acc == null) return { label: 'Sin datos', color: 'text-slate-400' };
  if (acc <= 30) return { label: `GPS (±${Math.round(acc)} m)`, color: 'text-emerald-600' };
  if (acc <= 200) return { label: `GPS / wifi (±${Math.round(acc)} m)`, color: 'text-emerald-600' };
  return { label: `Red celular (aprox. ±${acc >= 1000 ? `${(acc / 1000).toFixed(1)} km` : `${Math.round(acc)} m`})`, color: 'text-amber-600' };
}

// Distancia en km entre dos puntos (para el filtro local de puntos repetidos)
function distKm(a, b) {
  const R = 6371, toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat), dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

// ── Seguimiento continuo del recorrido ──
// Mientras el recorrido está en curso y la app está abierta, el celular toma
// un punto cada pocos segundos y se envían al servidor por lotes. Al pulsar
// "Detener" el servidor suma los km del trazo real.
// LIMITACIÓN: un navegador deja de entregar la ubicación cuando la pantalla
// se bloquea o la app pasa a segundo plano (sobre todo en iPhone). Por eso se
// mantiene la pantalla encendida (Wake Lock) y se avisa al usuario.
function useSeguimiento(trip, onKm) {
  const activo = trip?.estado === 'en_curso';
  const tripId = trip?.id;
  const [track, setTrack] = useState(trip?.track || []);
  const [ultimaAcc, setUltimaAcc] = useState(null);
  const [errorGps, setErrorGps] = useState('');
  const [pantallaActiva, setPantallaActiva] = useState(false);
  const buffer = useRef([]);
  const ultimo = useRef((trip?.track || []).slice(-1)[0] || null);
  const watchId = useRef(null);
  const wakeLock = useRef(null);

  const enviar = useCallback(async () => {
    if (!tripId || buffer.current.length === 0) return;
    const lote = buffer.current;
    buffer.current = [];
    try {
      const { data } = await tripAPI.track(tripId, lote);
      if (data?.km_gps != null) onKm?.(data.km_gps);
    } catch {
      buffer.current = [...lote, ...buffer.current]; // sin conexión: se reintenta luego
    }
  }, [tripId, onKm]);

  useEffect(() => {
    if (!activo || !navigator.geolocation) return undefined;

    const alPunto = (pos) => {
      const p = { lat: pos.coords.latitude, lng: pos.coords.longitude, acc: Math.round(pos.coords.accuracy || 0), ts: pos.timestamp || Date.now() };
      setUltimaAcc(p.acc);
      setErrorGps('');
      const u = ultimo.current;
      // Evita llenar el trazo con el celular quieto: mínimo 5 s y 10 m entre puntos
      if (u && p.ts - u.ts < 5000 && distKm(u, p) < 0.01) return;
      ultimo.current = p;
      buffer.current.push(p);
      setTrack((t) => [...t, p]);
      if (buffer.current.length >= 15) enviar();
    };

    const iniciar = (altaPrecision) => {
      if (watchId.current != null) navigator.geolocation.clearWatch(watchId.current);
      watchId.current = navigator.geolocation.watchPosition(alPunto, (err) => {
        if (err.code === 1) { setErrorGps('Permiso de ubicación denegado: no se puede seguir el recorrido.'); return; }
        // Sin GPS: seguir con la ubicación por wifi / red celular
        if (altaPrecision) iniciar(false);
        else setErrorGps('Sin señal de ubicación por el momento. Se sigue intentando...');
      }, { enableHighAccuracy: altaPrecision, maximumAge: 5000, timeout: altaPrecision ? 30000 : 60000 });
    };
    iniciar(true);

    // Mantener la pantalla encendida mientras se sigue el recorrido
    const pedirWakeLock = async () => {
      try {
        if ('wakeLock' in navigator && document.visibilityState === 'visible') {
          wakeLock.current = await navigator.wakeLock.request('screen');
          setPantallaActiva(true);
          wakeLock.current.addEventListener?.('release', () => setPantallaActiva(false));
        }
      } catch { setPantallaActiva(false); }
    };
    pedirWakeLock();
    const alVolver = () => {
      if (document.visibilityState === 'visible') { pedirWakeLock(); iniciar(true); }
      enviar();
    };
    document.addEventListener('visibilitychange', alVolver);
    const intervalo = setInterval(enviar, 20000);

    return () => {
      if (watchId.current != null) navigator.geolocation.clearWatch(watchId.current);
      watchId.current = null;
      clearInterval(intervalo);
      document.removeEventListener('visibilitychange', alVolver);
      try { wakeLock.current?.release(); } catch { /* ya liberado */ }
      enviar();
    };
  }, [activo, enviar]);

  return { track, ultimaAcc, errorGps, pantallaActiva, enviar };
}

// ── Mapa (Leaflet + OpenStreetMap, sin costo ni llave) ──
function RutaMapa({ puntos, ruta, track }) {
  const elRef = useRef(null);
  const mapRef = useRef(null);
  const layerRef = useRef(null);

  useEffect(() => {
    if (!elRef.current || mapRef.current) return;
    const map = L.map(elRef.current, { attributionControl: true }).setView([4.65, -74.08], 12);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '© OpenStreetMap', maxZoom: 19,
    }).addTo(map);
    layerRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;
    // Recalcular tamaño varias veces (el modal puede no estar dimensionado al inicio)
    [100, 350, 700, 1200].forEach((t) => setTimeout(() => { try { map.invalidateSize(); } catch {} }, t));
    return () => { map.remove(); mapRef.current = null; };
  }, []);

  useEffect(() => {
    const map = mapRef.current, layer = layerRef.current;
    if (!map || !layer) return;
    layer.clearLayers();
    const coords = (puntos || []).filter(p => p.lat != null && p.lng != null).map(p => [p.lat, p.lng]);
    if (coords.length === 0) return;

    // Trazo REAL tomado por el celular (verde) — solo puntos razonablemente precisos
    const trazo = (track || []).filter(p => p.acc == null || p.acc <= 200).map(p => [p.lat, p.lng]);
    const tieneTrazo = trazo.length >= 2;
    // Ruta estimada por calles entre las paradas (azul, de referencia)
    const tieneRuta = Array.isArray(ruta) && ruta.length >= 2;
    if (tieneRuta) {
      L.polyline(ruta, { color: '#0ea5e9', weight: tieneTrazo ? 3 : 5, opacity: tieneTrazo ? 0.45 : 0.85, dashArray: tieneTrazo ? '6' : null }).addTo(layer);
    } else if (coords.length >= 2 && !tieneTrazo) {
      L.polyline(coords, { color: '#0ea5e9', weight: 4, opacity: 0.6, dashArray: '6' }).addTo(layer);
    }
    if (tieneTrazo) L.polyline(trazo, { color: '#16a34a', weight: 5, opacity: 0.9 }).addTo(layer);

    puntos.forEach((p, i) => {
      const color = p.tipo === 'salida' ? '#16a34a' : p.tipo === 'regreso' ? '#dc2626' : '#0ea5e9';
      L.circleMarker([p.lat, p.lng], { radius: 9, color: '#fff', weight: 2, fillColor: color, fillOpacity: 1 })
        .bindTooltip(`${i === 0 ? 'Salida' : p.tipo === 'regreso' ? 'Regreso' : (i + '. ' + (p.label || 'Visita'))}`, { permanent: false })
        .addTo(layer);
    });
    // Posición actual (último punto del trazo)
    const actual = (track || []).slice(-1)[0];
    if (actual) {
      L.circle([actual.lat, actual.lng], { radius: Math.min(actual.acc || 30, 3000), color: '#16a34a', weight: 1, fillOpacity: 0.08 }).addTo(layer);
    }
    map.invalidateSize();
    const boundsCoords = [...coords, ...(tieneTrazo ? trazo : []), ...(tieneRuta ? ruta : [])];
    map.fitBounds(L.latLngBounds(boundsCoords), { padding: [30, 30], maxZoom: 16 });
  }, [puntos, ruta, track]);

  return <div ref={elRef} className="w-full h-56 rounded-xl overflow-hidden border border-slate-200" />;
}

export default function RecorridoModal({ onClose, onSaved, initialTrip }) {
  const [medio, setMedio] = useState(initialTrip?.medio || 'CARRO');
  const [trip, setTrip] = useState(initialTrip || null);
  const [cliente, setCliente] = useState(CLIENTE_VACIO);
  const [aviso, setAviso] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [kmGps, setKmGps] = useState(parseFloat(initialTrip?.km_gps || 0));
  const [totalConfirm, setTotalConfirm] = useState(() => {
    if (initialTrip?.estado !== 'finalizado') return '';
    const g = parseFloat(initialTrip.km_gps || 0);
    return String(g > 0 ? g : parseFloat(initialTrip.total_km_estimado || 0));
  });

  const { track, ultimaAcc, errorGps, pantallaActiva, enviar } = useSeguimiento(trip, setKmGps);

  const puntos = trip?.puntos || [];
  const estimado = parseFloat(trip?.total_km_estimado || 0);
  const tarifa = medio === 'CARRO' ? TARIFAS.CARRO : TARIFAS.MOTO;
  const finalizado = trip?.estado === 'finalizado';
  const enCurso = trip?.estado === 'en_curso';
  const numVisitas = puntos.filter(p => p.tipo === 'visita').length;
  const fuente = fuenteUbicacion(ultimaAcc);

  const run = async (fn) => {
    setBusy(true); setError('');
    try { await fn(); }
    catch (err) { setError(err.response?.data?.error || err.message || 'Ocurrió un error'); }
    finally { setBusy(false); }
  };

  const iniciar = () => run(async () => {
    const pos = await getPosition();
    const { data } = await tripAPI.start({ medio, fecha: new Date().toISOString().split('T')[0], punto: { ...pos, label: 'Salida', tipo: 'salida' } });
    setTrip(data);
  });

  const registrarLlegada = () => run(async () => {
    if (!cliente.nombre.trim()) { setError('Escribe el nombre o el NIT del cliente / lugar de la visita.'); return; }
    const pos = await getPosition();
    // Si el cliente no estaba guardado (y tiene NIT), se guarda por primera vez
    const c = await asegurarCliente(cliente);
    const { data } = await tripAPI.addPoint(trip.id, { ...pos, label: c.nombre.trim(), tipo: 'visita', client_id: c.client_id, nit: c.nit || null });
    setTrip(data);
    setCliente(CLIENTE_VACIO);
    setAviso(c.nuevo ? `Cliente nuevo guardado por primera vez: ${c.nombre} (NIT ${c.nit}).` : '');
  });

  const detener = () => run(async () => {
    const pos = await getPosition();
    await enviar(); // sube los últimos puntos del trazo antes de cerrar
    const { data } = await tripAPI.finish(trip.id, { ...pos, label: 'Regreso', tipo: 'regreso' });
    setTrip(data);
    const g = parseFloat(data.km_gps || 0);
    setKmGps(g);
    setTotalConfirm(String(g > 0 ? g : parseFloat(data.total_km_estimado || 0)));
  });

  const deshacer = () => run(async () => {
    const { data } = await tripAPI.undoLast(trip.id);
    setTrip(data);
  });

  const confirmar = () => run(async () => {
    const total = parseFloat(totalConfirm);
    if (Number.isNaN(total) || total < 0) { setError('Ingresa un total de kilómetros válido.'); return; }
    await tripAPI.confirm(trip.id, total);
    onSaved?.();
    onClose();
  });

  const cancelar = () => run(async () => {
    if (!confirm('¿Descartar este recorrido? No se guardará ningún kilometraje de él.')) return;
    if (trip && trip.estado !== 'confirmado') { try { await tripAPI.remove(trip.id); } catch {} }
    onClose();
  });

  const totalNum = parseFloat(totalConfirm) || 0;
  const kmTrazo = Math.max(kmGps, 0);

  return (
    <div className="fixed inset-0 bg-black/50 z-[300] flex items-end justify-center" onClick={e => e.target === e.currentTarget && onClose()}>
      <div className="bg-white rounded-t-[20px] w-full max-w-[480px] max-h-[94vh] overflow-auto p-5 pb-10">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-lg font-extrabold flex items-center gap-2"><Navigation size={20} className="text-colsein-500" /> Recorrido con GPS</h2>
          <button onClick={onClose} className="w-8 h-8 rounded-lg bg-slate-100 flex items-center justify-center"><X size={18} /></button>
        </div>

        {error && (
          <div className="bg-red-50 border border-red-200 rounded-xl p-3 mb-3 flex items-start gap-2">
            <AlertTriangle size={14} className="text-red-500 mt-0.5 shrink-0" />
            <p className="text-xs font-semibold text-red-600">{error}</p>
          </div>
        )}
        {aviso && (
          <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3 mb-3 flex items-start gap-2">
            <Sparkles size={14} className="text-emerald-600 mt-0.5 shrink-0" />
            <p className="text-xs font-semibold text-emerald-700">{aviso}</p>
          </div>
        )}

        {/* PASO 0 — elegir medio e iniciar */}
        {!trip && (
          <>
            <p className="text-xs text-slate-500 mb-3 leading-relaxed">
              Al <strong>iniciar</strong>, la app va registrando tu recorrido real (GPS y, si no hay señal, wifi o red celular).
              Registra la <strong>llegada a cada visita</strong> y al final pulsa <strong>Detener</strong>: se cuentan los kilómetros recorridos y tú los confirmas.
            </p>
            <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-2 mb-3 leading-relaxed">
              📱 Mantén la app <strong>abierta</strong> durante el recorrido (la pantalla se mantendrá encendida). Si bloqueas el celular o cambias de app, el navegador deja de recibir la ubicación y ese tramo se estima por carretera entre las paradas.
            </p>
            <label className="label-field">Medio de transporte</label>
            <div className="flex gap-2 mb-4">
              {['CARRO', 'MOTO'].map(m => (
                <button key={m} onClick={() => setMedio(m)} className={`flex-1 flex items-center justify-center gap-2 py-3 rounded-xl font-semibold text-sm transition-all ${medio === m ? 'bg-colsein-500 text-white' : 'bg-slate-100 text-slate-700 border border-slate-200'}`}>
                  {m === 'CARRO' ? <Car size={16} /> : <Bike size={16} />} {m}
                </button>
              ))}
            </div>
            <button onClick={iniciar} disabled={busy} className="btn-primary w-full !py-3 !bg-emerald-500 hover:!bg-emerald-600">
              {busy ? <span className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" /> : <MapPin size={18} />}
              {busy ? 'Obteniendo ubicación...' : 'Iniciar recorrido (registrar salida)'}
            </button>
          </>
        )}

        {/* PASOS 1+ — recorrido en curso o finalizado */}
        {trip && (
          <>
            <RutaMapa puntos={puntos} ruta={trip?.ruta} track={track} />

            {/* Seguimiento en vivo */}
            {enCurso && (
              <div className="mt-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2">
                <div className="flex items-center justify-between">
                  <p className="text-[11px] font-bold text-emerald-700 flex items-center gap-1.5">
                    <span className="relative flex w-2 h-2"><span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" /><span className="relative inline-flex rounded-full w-2 h-2 bg-emerald-500" /></span>
                    Registrando recorrido
                  </p>
                  <p className="text-sm font-extrabold text-emerald-700">{fmtNum(kmTrazo)} km</p>
                </div>
                <p className="text-[10px] text-slate-500 mt-0.5 flex items-center gap-1">
                  <Radio size={10} /> Señal: <span className={`font-semibold ${fuente.color}`}>{fuente.label}</span> · {track.length} puntos
                  {pantallaActiva && ' · pantalla encendida'}
                </p>
                {errorGps && <p className="text-[10px] text-red-600 font-semibold mt-0.5">{errorGps}</p>}
              </div>
            )}

            {/* Lista de paradas */}
            <div className="mt-3 space-y-1.5">
              {puntos.map((p, i) => (
                <div key={i} className="flex items-center gap-2 text-xs">
                  <span className={`w-6 h-6 rounded-full flex items-center justify-center text-white text-[10px] font-bold shrink-0 ${p.tipo === 'salida' ? 'bg-emerald-500' : p.tipo === 'regreso' ? 'bg-red-500' : 'bg-colsein-500'}`}>
                    {p.tipo === 'salida' ? <Home size={12} /> : p.tipo === 'regreso' ? <Flag size={12} /> : i}
                  </span>
                  <span className="font-semibold text-slate-700 flex-1 truncate">
                    {p.tipo === 'salida' ? 'Salida' : p.tipo === 'regreso' ? 'Regreso (casa/oficina)' : p.label}
                    {p.nit && <span className="block text-[10px] font-normal text-slate-400 font-mono">NIT {p.nit}</span>}
                  </span>
                  {trip.legs?.[i - 1] && i > 0 && (
                    <span className="text-[10px] text-slate-400 font-mono">{fmtNum(parseFloat(trip.legs[i - 1].km))} km</span>
                  )}
                </div>
              ))}
            </div>

            {/* Estimación por carretera entre paradas (referencia) */}
            {puntos.length >= 2 && !finalizado && (
              <p className="mt-2 text-[10px] text-slate-400">
                Estimado por carretera entre las paradas: {fmtNum(estimado)} km ({trip.metodo === 'ruta' ? 'ruta real' : 'aprox.'})
              </p>
            )}

            {/* Acciones durante el recorrido */}
            {!finalizado && (
              <div className="mt-4 space-y-2">
                <ClientePicker value={cliente} onChange={setCliente} />
                <button onClick={registrarLlegada} disabled={busy} className="btn-primary w-full !py-3">
                  {busy ? <span className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" /> : <MapPin size={18} />}
                  {busy ? 'Registrando...' : 'Registrar llegada a esta visita'}
                </button>
                <div className="flex gap-2">
                  {puntos.length > 1 && (
                    <button onClick={deshacer} disabled={busy} className="btn-outline flex-1 !py-2.5 !text-xs"><Undo2 size={14} /> Deshacer última</button>
                  )}
                  <button onClick={detener} disabled={busy} className="flex-1 py-2.5 rounded-xl text-xs font-bold bg-red-500 text-white hover:bg-red-600 disabled:opacity-50 flex items-center justify-center gap-1">
                    <Square size={13} fill="currentColor" /> Detener recorrido
                  </button>
                </div>
              </div>
            )}

            {/* Confirmación final */}
            {finalizado && (
              <div className="mt-4 bg-emerald-50 border border-emerald-200 rounded-xl p-3">
                <p className="text-xs font-bold text-emerald-700 mb-2 flex items-center gap-1"><CheckCircle size={14} /> Recorrido detenido: confirma los kilómetros</p>
                <div className="grid grid-cols-2 gap-2 mb-3">
                  <button type="button" onClick={() => kmTrazo > 0 && setTotalConfirm(String(kmTrazo))}
                    className={`rounded-lg p-2 text-left border ${kmTrazo > 0 && totalNum === kmTrazo ? 'border-emerald-500 bg-white' : 'border-slate-200 bg-white/60'}`}>
                    <p className="text-[9px] font-bold text-slate-500 uppercase">Recorrido real (GPS / red)</p>
                    <p className="text-lg font-extrabold text-emerald-700">{kmTrazo > 0 ? `${fmtNum(kmTrazo)} km` : '—'}</p>
                    <p className="text-[9px] text-slate-400">{kmTrazo > 0 ? `${track.length} puntos registrados` : 'Sin trazo suficiente'}</p>
                  </button>
                  <button type="button" onClick={() => setTotalConfirm(String(estimado))}
                    className={`rounded-lg p-2 text-left border ${totalNum === estimado ? 'border-colsein-500 bg-white' : 'border-slate-200 bg-white/60'}`}>
                    <p className="text-[9px] font-bold text-slate-500 uppercase">Por carretera entre paradas</p>
                    <p className="text-lg font-extrabold text-colsein-600">{fmtNum(estimado)} km</p>
                    <p className="text-[9px] text-slate-400">{trip.metodo === 'ruta' ? 'Ruta real por calles' : 'Estimado interno (aprox.)'}</p>
                  </button>
                </div>
                <label className="label-field">Kilómetros recorridos</label>
                <input type="number" value={totalConfirm} onChange={e => setTotalConfirm(e.target.value)} className="input-field font-mono mb-1" />
                <p className="text-[11px] text-slate-400 mb-2">Toca una de las opciones de arriba o ajusta el total. El aprobador verá también la estimación.</p>
                <div className="flex justify-between text-xs mb-3 px-1">
                  <span className="text-slate-500">Valor a pagar ({numVisitas} visita{numVisitas !== 1 ? 's' : ''})</span>
                  <span className="font-bold text-colsein-600">{fmt(totalNum * tarifa)}</span>
                </div>
                <button onClick={confirmar} disabled={busy} className="btn-primary w-full !py-3 !bg-emerald-500 hover:!bg-emerald-600">
                  {busy ? <span className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" /> : <CheckCircle size={18} />}
                  {busy ? 'Confirmando...' : 'Confirmar y agregar al reporte'}
                </button>
              </div>
            )}

            <button onClick={cancelar} disabled={busy} className="w-full mt-3 text-xs font-semibold text-red-500 flex items-center justify-center gap-1 py-2">
              <Trash2 size={13} /> Cancelar y descartar este recorrido
            </button>
          </>
        )}
      </div>
    </div>
  );
}
