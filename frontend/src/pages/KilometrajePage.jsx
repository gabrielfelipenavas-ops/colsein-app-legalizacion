import { useState, useEffect } from 'react';
import { Plus, ArrowLeft, ArrowRight, Receipt, Car, Bike, CheckCircle, AlertTriangle, Send, Navigation, Flag, Lock, Unlock, Trash2 } from 'lucide-react';
import { kmAPI, reportAPI, tripAPI, authorizationAPI } from '../services/api';
import { fmt, fmtNum, dateStr, monthName, ESTADOS_FLUJO_LABEL, ESTADOS_COLOR, ESTADOS_BLOQUEADOS } from '../utils/helpers';
import MensajeRevisor from '../components/MensajeRevisor';
import AddEntryModal from '../components/AddEntryModal';
import RecorridoModal from '../components/RecorridoModal';

export default function KilometrajePage() {
  const [reports, setReports] = useState([]);
  const [period, setPeriod] = useState({ month: new Date().getMonth() + 1, year: new Date().getFullYear() });
  const [showAdd, setShowAdd] = useState(false);
  const [showTrip, setShowTrip] = useState(false);
  const [activeTrip, setActiveTrip] = useState(null);

  const load = () => {
    kmAPI.getReports({ mes: period.month, anio: period.year }).then(r => setReports(r.data)).catch(() => {});
  };
  useEffect(load, [period]);

  // Detectar un recorrido en curso o finalizado (sin confirmar) para reanudarlo
  const loadActiveTrip = () => {
    tripAPI.list().then(r => {
      const t = (r.data || []).find(x => x.estado === 'en_curso' || x.estado === 'finalizado');
      setActiveTrip(t || null);
    }).catch(() => {});
  };
  useEffect(loadActiveTrip, []);

  const descartarRecorrido = async () => {
    if (!confirm('¿Descartar el recorrido sin terminar? No se guardará ningún kilometraje de ese recorrido.')) return;
    try { await tripAPI.discardUnconfirmed(); } catch {}
    setActiveTrip(null);
    loadActiveTrip();
  };

  const report = reports[0];
  const entries = report?.entries || [];
  const totalKm = parseFloat(report?.total_km || 0);
  const totalValorKm = parseFloat(report?.total_valor_km || 0);
  const totalPeajes = parseFloat(report?.total_peajes || 0);
  const totalTaxis = parseFloat(report?.total_taxis || 0);
  const valorTotal = parseFloat(report?.valor_total || 0);

  const prevMonth = () => setPeriod(p => ({ month: p.month === 1 ? 12 : p.month - 1, year: p.month === 1 ? p.year - 1 : p.year }));
  const nextMonth = () => setPeriod(p => ({ month: p.month === 12 ? 1 : p.month + 1, year: p.month === 12 ? p.year + 1 : p.year }));

  // El reporte de kilometraje funciona como una legalización: se envía, la
  // asistente lo revisa, el gerente lo aprueba o lo devuelve con un mensaje.
  const estado = report?.estado || 'borrador';
  const bloqueado = ESTADOS_BLOQUEADOS.includes(estado);

  const handleSubmit = async () => {
    if (!report) return;
    const msg = estado === 'rechazado'
      ? `¿Reenviar el kilometraje de ${monthName(period.month - 1)} con las correcciones? Volverá a revisión y aprobación.`
      : `¿Enviar el kilometraje de ${monthName(period.month - 1)} para revisión y aprobación? Después no podrás modificarlo sin autorización.`;
    if (!confirm(msg)) return;
    try {
      await kmAPI.submitReport(report.id);
      load();
    } catch (err) {
      alert(err.response?.data?.error || 'Error al enviar');
    }
  };

  const solicitarModificacion = async () => {
    const motivo = prompt('¿Por qué necesitas modificar este reporte de kilometraje? (obligatorio)');
    if (!motivo || !motivo.trim()) return;
    try {
      const { data } = await authorizationAPI.request({
        tipo: 'modificacion',
        concepto: `Modificar Kilometraje ${monthName(period.month - 1)} ${period.year}`,
        detalle: motivo.trim(),
        ref_tipo: 'kilometraje',
        ref_id: report.id,
      });
      alert(data.estado === 'autorizado'
        ? 'Reporte desbloqueado: ya puedes modificarlo.'
        : 'Solicitud enviada. Cuando gerencia la autorice, el reporte volverá a borrador para que puedas editarlo y reenviarlo.');
      load();
    } catch (err) {
      alert(err.response?.data?.error || 'No se pudo crear la solicitud de modificación');
    }
  };

  const eliminarRegistro = async (e) => {
    if (!confirm(`¿Eliminar el registro de ${e.cliente_nombre} (${dateStr(e.fecha)})?`)) return;
    try {
      await kmAPI.deleteEntry(e.id);
      load();
    } catch (err) {
      alert(err.response?.data?.error || 'No se pudo eliminar el registro');
    }
  };

  const downloadExcel = async () => {
    if (!report) return;
    try {
      const { data } = await reportAPI.downloadKmExcel(report.id);
      const url = URL.createObjectURL(data);
      const a = document.createElement('a');
      a.href = url;
      a.download = `Registro_Transporte_${monthName(period.month - 1)}_${period.year}.xlsx`;
      a.click();
    } catch { alert('Error al generar Excel'); }
  };

  return (
    <>
      {/* Period Selector */}
      <div className="card mx-4">
        <div className="flex items-center justify-between">
          <button onClick={prevMonth} className="btn-outline !p-2 !rounded-lg"><ArrowLeft size={16} /></button>
          <div className="text-center">
            <p className="text-base font-extrabold text-colsein-600">{monthName(period.month - 1)} {period.year}</p>
            <p className="text-[11px] text-slate-400">{entries.length} registros</p>
            {report && (
              <span className={`inline-flex items-center gap-1 mt-1 px-2 py-0.5 rounded-full text-[10px] font-semibold ${ESTADOS_COLOR[estado] || ''}`}>
                {bloqueado && <Lock size={10} />} {ESTADOS_FLUJO_LABEL[estado] || estado}
              </span>
            )}
          </div>
          <button onClick={nextMonth} className="btn-outline !p-2 !rounded-lg"><ArrowRight size={16} /></button>
        </div>
        {report && <MensajeRevisor obs={report.ultima_observacion} estado={estado} queCorregir="los registros (puedes agregar o eliminar visitas)" />}
      </div>

      {/* Summary */}
      <div className="px-4 pt-3 grid grid-cols-4 gap-1.5">
        {[
          { l: 'Kilometraje', v: fmt(totalValorKm), s: `${fmtNum(totalKm)} km` },
          { l: 'Peajes', v: fmt(totalPeajes) },
          { l: 'Taxis', v: fmt(totalTaxis) },
          { l: 'Total', v: fmt(valorTotal), s: 'A pagar' },
        ].map((s, i) => (
          <div key={i} className="bg-white rounded-xl p-2.5 text-center shadow-sm ring-1 ring-slate-100">
            <p className="text-[9px] text-slate-400 font-semibold uppercase">{s.l}</p>
            <p className="text-[13px] font-extrabold text-colsein-600 mt-1 tracking-tight">{s.v}</p>
            {s.s && <p className="text-[9px] text-slate-400 mt-0.5">{s.s}</p>}
          </div>
        ))}
      </div>

      {/* Actions */}
      {bloqueado ? (
        <div className="mx-4 mt-3 p-3 rounded-xl bg-slate-100 border border-slate-200">
          <p className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
            <Lock size={14} className="shrink-0" />
            {estado === 'aprobado' ? 'Este reporte ya fue aprobado.' : 'Este reporte ya fue enviado y está en revisión/aprobación.'} No se puede modificar.
          </p>
          <button onClick={solicitarModificacion} className="mt-2 text-xs text-violet-600 font-bold flex items-center gap-1">
            <Unlock size={13} /> Solicitar autorización de modificación
          </button>
        </div>
      ) : (
        <div className="px-4 pt-3 flex gap-2">
          <button onClick={() => setShowAdd(true)} className="btn-primary flex-1"><Plus size={18} /> Registrar Visita</button>
          {report && entries.length > 0 && (
            <button onClick={handleSubmit} className="btn-outline !px-3 !border-colsein-500 !text-colsein-600 flex items-center gap-1 text-xs font-bold">
              <Send size={16} /> {estado === 'rechazado' ? 'Reenviar' : 'Enviar'}
            </button>
          )}
        </div>
      )}
      <div className="px-4 pt-2">
        {activeTrip ? (
          <button onClick={() => setShowTrip(true)}
            className="w-full py-3 rounded-xl bg-amber-500 text-white font-bold text-sm flex items-center justify-center gap-2 shadow-md animate-pulse">
            <Flag size={16} /> {activeTrip.estado === 'finalizado' ? 'Confirmar recorrido' : 'Finalizar recorrido en curso'}
          </button>
        ) : (
          <button onClick={() => setShowTrip(true)} className="btn-outline w-full !border-colsein-500 !text-colsein-600 hover:!bg-colsein-50">
            <Navigation size={16} /> Iniciar recorrido con GPS (estimar km)
          </button>
        )}
        {activeTrip && (
          <div className="text-center mt-1.5">
            <p className="text-[11px] text-amber-700 font-semibold">
              {activeTrip.estado === 'finalizado'
                ? 'Tienes un recorrido finalizado sin confirmar. Pulsa "Confirmar recorrido" para guardar los km.'
                : 'Tienes un recorrido sin cerrar. Al llegar a tu destino, pulsa "Finalizar recorrido".'}
            </p>
            <button onClick={descartarRecorrido} className="text-[11px] text-red-500 font-semibold underline mt-1">
              Descartar recorrido sin terminar
            </button>
          </div>
        )}
      </div>

      {/* Table */}
      <div className="card mx-4 mt-3 !p-3 overflow-x-auto">
        <h3 className="flex items-center gap-2 text-sm font-bold mb-2"><Receipt size={16} className="text-colsein-500" /> Detalle</h3>
        <table className="w-full text-xs">
          <thead>
            <tr className="border-b-2 border-slate-200">
              <th className="text-left py-2 px-1 text-[10px] font-bold uppercase tracking-wide text-slate-400">Fecha</th>
              <th className="text-left py-2 px-1 text-[10px] font-bold uppercase tracking-wide text-slate-400">Cliente</th>
              <th className="text-center py-2 px-1 text-[10px] font-bold uppercase tracking-wide text-slate-400">Medio</th>
              <th className="text-right py-2 px-1 text-[10px] font-bold uppercase tracking-wide text-slate-400">Km</th>
              <th className="text-right py-2 px-1 text-[10px] font-bold uppercase tracking-wide text-slate-400">Valor Km</th>
              <th className="text-right py-2 px-1 text-[10px] font-bold uppercase tracking-wide text-slate-400">Apoyos</th>
              {!bloqueado && <th className="w-6" />}
            </tr>
          </thead>
          <tbody>
            {entries.map(e => {
              const tk = parseFloat(e.total_km);
              // La columna "Valor Km" muestra SOLO el kilometraje (km × tarifa),
              // como en el Desglose de Costos de Reportes. Peajes, parqueaderos,
              // taxis y otros van aparte en "Apoyos" (antes se sumaban todos en
              // una sola columna "Valor" y la fila parecía tener el km inflado).
              const valorKm = parseFloat(e.valor_km || 0);
              // Un taxi ya incluido en una legalización de gastos se paga por esa
              // legalización (rubro Transportes), no por este reporte.
              const taxiLegalizado = !!e.taxiExpense?.legalization_id;
              const apoyos = parseFloat(e.peajes || 0) + parseFloat(e.parqueaderos || 0) + (taxiLegalizado ? 0 : parseFloat(e.taxis || 0)) + parseFloat(e.otros || 0);
              return (
                <tr key={e.id} className="border-b border-slate-100">
                  <td className="py-2 px-1 font-mono text-[11px] whitespace-nowrap">{dateStr(e.fecha)}</td>
                  <td className="py-2 px-1 font-semibold max-w-[100px] truncate">
                    {e.cliente_nombre}
                    {e.Client?.nit && <span className="block text-[8px] font-normal text-slate-400 font-mono">NIT {e.Client.nit}</span>}
                    {taxiLegalizado && (
                      <span className="block text-[8px] font-bold text-violet-700 whitespace-nowrap" title="El taxi de este registro se paga por la legalización de gastos, no por este reporte">
                        🚕 Taxi en Legalización #{e.taxiExpense.legalization_id}
                      </span>
                    )}
                  </td>
                  <td className="py-2 px-1 text-center">
                    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-semibold ${e.medio === 'CARRO' ? 'bg-colsein-50 text-colsein-600' : 'bg-amber-50 text-amber-600'}`}>
                      {e.medio === 'CARRO' ? <Car size={10} /> : <Bike size={10} />} {e.medio}
                    </span>
                  </td>
                  <td className="py-2 px-1 text-right font-mono">
                    {tk}
                    {parseFloat(e.distancia_api || 0) > 0 && parseFloat(e.distancia_api) !== tk && (
                      <span className="block text-[8px] text-slate-400 font-normal">est. {parseFloat(e.distancia_api)}</span>
                    )}
                  </td>
                  <td className="py-2 px-1 text-right font-bold font-mono text-colsein-600">{fmt(valorKm)}</td>
                  <td className="py-2 px-1 text-right font-mono text-slate-500">{apoyos > 0 ? fmt(apoyos) : '—'}</td>
                  {!bloqueado && (
                    <td className="py-2 pl-1 text-right">
                      <button onClick={() => eliminarRegistro(e)} className="text-red-400 hover:text-red-600 p-1" title="Eliminar registro"><Trash2 size={12} /></button>
                    </td>
                  )}
                </tr>
              );
            })}
            {entries.length === 0 && (
              <tr><td colSpan={7} className="text-center text-slate-400 py-8">No hay registros para este periodo</td></tr>
            )}
          </tbody>
          {entries.length > 0 && (
            <tfoot>
              <tr className="bg-slate-50 font-bold">
                <td colSpan={3} className="py-2 px-1">TOTAL</td>
                <td className="py-2 px-1 text-right font-mono">{fmtNum(totalKm)}</td>
                <td className="py-2 px-1 text-right font-mono text-colsein-600">{fmt(totalValorKm)}</td>
                <td className="py-2 px-1 text-right font-mono text-slate-500">{fmt(Math.max(0, valorTotal - totalValorKm))}</td>
              </tr>
              <tr className="bg-colsein-50 font-extrabold">
                <td colSpan={4} className="py-2 px-1 text-colsein-700">TOTAL A PAGAR (km + apoyos)</td>
                <td colSpan={2} className="py-2 px-1 text-right font-mono text-colsein-700">{fmt(valorTotal)}</td>
              </tr>
            </tfoot>
          )}
        </table>
      </div>

      {/* Download */}
      {report && entries.length > 0 && (
        <div className="px-4 pt-3 pb-2">
          <button onClick={downloadExcel} className="btn-outline w-full !text-emerald-600 !border-emerald-500 hover:!bg-emerald-50">
            📊 Descargar Excel Formato Oficial
          </button>
        </div>
      )}

      {/* Policy */}
      <div className="mx-4 mt-2 p-3 bg-amber-50 border border-amber-200 rounded-xl">
        <div className="flex gap-2.5 items-start">
          <AlertTriangle size={16} className="text-amber-600 mt-0.5 shrink-0" />
          <p className="text-[11px] text-amber-800 leading-relaxed">
            <strong>Tarifas vigentes:</strong> Carro $600,65/km · Moto $507,03/km. Entregar antes del 5 del mes siguiente. No es acumulable.
          </p>
        </div>
      </div>

      {/* Add Entry Modal */}
      {showAdd && <AddEntryModal onClose={() => setShowAdd(false)} onSaved={() => { setShowAdd(false); load(); }} />}

      {/* Recorrido GPS Modal */}
      {showTrip && (
        <RecorridoModal
          initialTrip={activeTrip}
          onClose={() => { setShowTrip(false); loadActiveTrip(); }}
          onSaved={() => { setShowTrip(false); setActiveTrip(null); load(); loadActiveTrip(); }}
        />
      )}
    </>
  );
}
