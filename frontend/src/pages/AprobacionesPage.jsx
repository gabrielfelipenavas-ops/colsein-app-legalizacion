import { useState, useEffect } from 'react';
import { CheckCircle, XCircle, Eye, X, FileText, Route, Briefcase, Image as ImageIcon, MapPin, Calendar, User, Bell, ClipboardCheck, Check, Download } from 'lucide-react';
import { kmAPI, anticipoAPI, legalizationAPI, expenseAPI, authorizationAPI, reportAPI } from '../services/api';
import { fmt, dateStr, monthName, ESTADOS_LABEL, ESTADOS_FLUJO_LABEL, ESTADOS_COLOR } from '../utils/helpers';
import { useAuth } from '../context/AuthContext';
import SoporteViewer from '../components/SoporteViewer';
import VistosBuenos from '../components/VistosBuenos';
import MensajeRevisor from '../components/MensajeRevisor';

// flujo: legalizaciones y kilometraje ("rechazado" = devuelto para corrección)
function StatusBadge({ status, flujo = false }) {
  const label = (flujo ? ESTADOS_FLUJO_LABEL[status] : ESTADOS_LABEL[status]) || status;
  const color = ESTADOS_COLOR[status] || 'bg-slate-100 text-slate-600';
  return <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold ${color}`}>{label}</span>;
}

function ImageThumb({ src, alt }) {
  const [open, setOpen] = useState(false);
  if (!src) return null;
  const url = src.startsWith('http') ? src : src;
  // Soportes en PDF: no se pueden mostrar como imagen; se abren en el visor
  if (url.toLowerCase().split('?')[0].endsWith('.pdf')) {
    return (
      <>
        <button onClick={() => setOpen(true)} className="w-16 h-16 rounded-lg border border-blue-200 bg-blue-50 flex flex-col items-center justify-center text-blue-600" title="Ver soporte PDF">
          <FileText size={20} />
          <span className="text-[9px] font-bold mt-0.5">PDF</span>
        </button>
        {open && <SoporteViewer src={url} isPdf onClose={() => setOpen(false)} />}
      </>
    );
  }
  return (
    <>
      <button onClick={() => setOpen(true)} className="block">
        <img src={url} alt={alt} className="w-16 h-16 object-cover rounded-lg border border-slate-200" />
      </button>
      {open && (
        <div className="fixed inset-0 z-[999] bg-black/90 flex items-center justify-center p-4" onClick={() => setOpen(false)}>
          <button onClick={() => setOpen(false)} className="absolute top-4 right-4 w-10 h-10 rounded-full bg-white/20 text-white flex items-center justify-center"><X size={20} /></button>
          <img src={url} alt={alt} className="max-w-full max-h-full rounded-lg" onClick={e => e.stopPropagation()} />
        </div>
      )}
    </>
  );
}

// devolver: en legalizaciones y kilometraje "rechazar" significa DEVOLVER al
// colaborador para que corrija y reenvíe (el gerente la vuelve a recibir).
function ApprovalActions({ onApprove, onReject, disabled, devolver = false }) {
  const [showRejectForm, setShowRejectForm] = useState(false);
  const [comentarios, setComentarios] = useState('');
  const [loading, setLoading] = useState(false);

  const handleApprove = async () => {
    setLoading(true);
    try { await onApprove(comentarios); } finally { setLoading(false); }
  };
  const handleReject = async () => {
    if (!comentarios.trim()) {
      alert('Debes incluir un comentario explicando por qué no se aprueba.');
      return;
    }
    setLoading(true);
    try { await onReject(comentarios); } finally { setLoading(false); }
  };

  if (disabled) {
    return <div className="text-center text-xs text-slate-400 py-2">Solo lectura</div>;
  }

  return (
    <div className="space-y-2">
      {showRejectForm && (
        <div className="bg-red-50 border border-red-200 rounded-xl p-3">
          <label className="text-xs font-semibold text-red-700 mb-1 block">{devolver ? 'Mensaje para el colaborador: ¿qué debe corregir? (obligatorio)' : 'Motivo de rechazo (obligatorio)'}</label>
          <textarea
            value={comentarios}
            onChange={e => setComentarios(e.target.value)}
            placeholder={devolver ? 'Ej: La factura del 12/11 no tiene NIT; el valor del almuerzo no coincide con el soporte...' : 'Explica por qué no se autoriza...'}
            rows={3}
            className="w-full border border-red-200 rounded-lg p-2 text-sm bg-white"
          />
        </div>
      )}
      {!showRejectForm && (
        <textarea
          value={comentarios}
          onChange={e => setComentarios(e.target.value)}
          placeholder="Comentario opcional..."
          rows={2}
          className="w-full border border-slate-200 rounded-lg p-2 text-xs bg-white"
        />
      )}
      <div className="flex gap-2">
        {showRejectForm ? (
          <>
            <button onClick={() => setShowRejectForm(false)} className="btn-outline flex-1 !py-2.5 !text-xs">Cancelar</button>
            <button onClick={handleReject} disabled={loading} className="flex-1 py-2.5 rounded-xl text-xs font-bold bg-red-500 text-white hover:bg-red-600 disabled:opacity-50 flex items-center justify-center gap-1">
              <XCircle size={14} /> {loading ? 'Enviando...' : (devolver ? 'Devolver con este mensaje' : 'Confirmar rechazo')}
            </button>
          </>
        ) : (
          <>
            <button onClick={() => setShowRejectForm(true)} className="flex-1 py-2.5 rounded-xl text-xs font-bold border border-red-300 text-red-600 bg-white hover:bg-red-50 flex items-center justify-center gap-1">
              <XCircle size={14} /> {devolver ? 'Pedir cambios' : 'Rechazar'}
            </button>
            <button onClick={handleApprove} disabled={loading} className="flex-1 py-2.5 rounded-xl text-xs font-bold bg-emerald-500 text-white hover:bg-emerald-600 disabled:opacity-50 flex items-center justify-center gap-1">
              <CheckCircle size={14} /> {loading ? 'Aprobando...' : 'Aprobar'}
            </button>
          </>
        )}
      </div>
    </div>
  );
}

function KilometrajeReview({ report, onClose, onAction, canAct, canReview: puedeRevisar, onReviewAction }) {
  const canReview = puedeRevisar && !canAct;
  const entries = report.entries || [];
  return (
    <Modal title={`Reporte Km — ${monthName(report.periodo_mes - 1)} ${report.periodo_anio}`} onClose={onClose}>
      <div className="space-y-3">
        <div className="bg-slate-50 rounded-xl p-3">
          <div className="flex items-center gap-2 text-sm font-bold mb-1"><User size={14} /> {report.User?.nombre}</div>
          <p className="text-xs text-slate-500">CC {report.User?.cedula} · {report.User?.zona} · {report.User?.vehiculo_tipo} {report.User?.placa}</p>
          <div className="mt-2"><StatusBadge status={report.estado} flujo /></div>
          <MensajeRevisor obs={report.ultima_observacion} estado={report.estado} queCorregir="los registros" />
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div className="bg-blue-50 rounded-xl p-3">
            <p className="text-[10px] text-slate-500">Total Km</p>
            <p className="text-sm font-extrabold">{parseFloat(report.total_km || 0)} km</p>
          </div>
          <div className="bg-emerald-50 rounded-xl p-3">
            <p className="text-[10px] text-slate-500">Valor total</p>
            <p className="text-sm font-extrabold text-emerald-700">{fmt(parseFloat(report.valor_total || 0))}</p>
          </div>
          <div className="bg-amber-50 rounded-xl p-3">
            <p className="text-[10px] text-slate-500">Peajes</p>
            <p className="text-xs font-bold">{fmt(parseFloat(report.total_peajes || 0))}</p>
          </div>
          <div className="bg-violet-50 rounded-xl p-3">
            <p className="text-[10px] text-slate-500">Taxis + Parq.</p>
            <p className="text-xs font-bold">{fmt(parseFloat(report.total_taxis || 0) + parseFloat(report.total_parqueaderos || 0))}</p>
          </div>
        </div>

        <div>
          <p className="text-xs font-bold mb-2">Registros ({entries.length})</p>
          <div className="space-y-2 max-h-[40vh] overflow-auto">
            {entries.map(e => (
              <div key={e.id} className="border border-slate-200 rounded-xl p-3">
                <div className="flex justify-between mb-1">
                  <p className="text-xs font-bold">
                    {e.cliente_nombre}
                    {e.Client?.nit && <span className="block text-[10px] font-normal text-slate-400 font-mono">NIT {e.Client.nit}</span>}
                  </p>
                  <p className="text-[10px] text-slate-400">{dateStr(e.fecha)}</p>
                </div>
                <div className="grid grid-cols-3 gap-2 text-[10px] text-slate-500 mb-2">
                  <div><span className="font-bold text-slate-700">{e.medio}</span> · {parseFloat(e.total_km)} km</div>
                  <div>Valor: {fmt(parseFloat(e.valor_km || 0))}</div>
                  <div>Total: {fmt(parseFloat(e.valor_km || 0) + parseFloat(e.peajes || 0) + parseFloat(e.parqueaderos || 0) + parseFloat(e.taxis || 0) + parseFloat(e.otros || 0))}</div>
                </div>
                {parseFloat(e.distancia_api || 0) > 0 && (
                  <p className="text-[10px] text-slate-400 mb-2">
                    📍 Estimado GPS: <strong className="text-colsein-600">{parseFloat(e.distancia_api)} km</strong>
                    {' · '}Registrado por el vendedor: <strong className="text-slate-700">{parseFloat(e.total_km)} km</strong>
                  </p>
                )}
                {(parseFloat(e.peajes) > 0 || parseFloat(e.parqueaderos) > 0 || parseFloat(e.taxis) > 0 || parseFloat(e.otros) > 0) && (
                  <div className="flex gap-2 flex-wrap">
                    {parseFloat(e.peajes) > 0 && (
                      <div className="text-center">
                        <p className="text-[9px] text-slate-500 mb-0.5">Peaje {fmt(e.peajes)}</p>
                        {e.peaje_foto ? <ImageThumb src={e.peaje_foto} alt="peaje" /> : <span className="text-[9px] text-red-500">Sin foto</span>}
                      </div>
                    )}
                    {parseFloat(e.parqueaderos) > 0 && (
                      <div className="text-center">
                        <p className="text-[9px] text-slate-500 mb-0.5">Parq. {fmt(e.parqueaderos)}</p>
                        {e.parqueadero_foto ? <ImageThumb src={e.parqueadero_foto} alt="parq" /> : <span className="text-[9px] text-red-500">Sin foto</span>}
                      </div>
                    )}
                    {parseFloat(e.taxis) > 0 && (
                      <div className="text-center">
                        <p className="text-[9px] text-slate-500 mb-0.5">Taxi {fmt(e.taxis)}</p>
                        {e.taxi_foto ? <ImageThumb src={e.taxi_foto} alt="taxi" /> : <span className="text-[9px] text-red-500">Sin foto</span>}
                      </div>
                    )}
                    {parseFloat(e.otros) > 0 && (
                      <div className="text-center">
                        <p className="text-[9px] text-slate-500 mb-0.5">Otros {fmt(e.otros)}</p>
                        {e.otros_foto ? <ImageThumb src={e.otros_foto} alt="otros" /> : <span className="text-[9px] text-red-500">Sin foto</span>}
                      </div>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>

        {canReview && (
          <ReviewActions
            titulo="Revisión del reporte de kilometraje"
            onReview={(c) => onReviewAction('revisar', c)}
            onReturn={(c) => onReviewAction('rechazar', c)}
          />
        )}

        {(canAct || !canReview) && (
          <ApprovalActions
            devolver
            disabled={!canAct}
            onApprove={(c) => onAction('aprobar', c)}
            onReject={(c) => onAction('rechazar', c)}
          />
        )}
      </div>
    </Modal>
  );
}

function AnticipoReview({ anticipo, onClose, onAction, canAct }) {
  return (
    <Modal title={`Anticipo ${anticipo.consecutivo}`} onClose={onClose}>
      <div className="space-y-3">
        <div className="bg-slate-50 rounded-xl p-3">
          <div className="flex items-center gap-2 text-sm font-bold mb-1"><User size={14} /> {anticipo.User?.nombre}</div>
          <p className="text-xs text-slate-500">{anticipo.User?.zona}</p>
          <div className="mt-2"><StatusBadge status={anticipo.estado} /></div>
        </div>

        <div>
          <p className="text-xs font-bold text-slate-700 mb-1 flex items-center gap-1"><MapPin size={12} /> Destino</p>
          <p className="text-sm">{anticipo.ciudad_destino} <span className="text-[10px] text-slate-400">({anticipo.destino_tipo})</span></p>
        </div>

        <div>
          <p className="text-xs font-bold text-slate-700 mb-1 flex items-center gap-1"><Calendar size={12} /> Fechas</p>
          <p className="text-sm">{dateStr(anticipo.fecha_ida)} → {dateStr(anticipo.fecha_regreso)} <span className="text-[10px] text-slate-400">({anticipo.duracion_dias} días)</span></p>
        </div>

        <div>
          <p className="text-xs font-bold text-slate-700 mb-1">Motivo</p>
          <p className="text-xs text-slate-600">{anticipo.motivo}</p>
        </div>

        <div className="bg-slate-50 rounded-xl p-3 space-y-1">
          <p className="text-[10px] font-bold text-slate-600 mb-1">Presupuesto diario</p>
          <Row k="Alojamiento/día" v={fmt(anticipo.alojamiento_dia)} />
          <Row k="Alimentación/día" v={fmt(anticipo.alimentacion_dia)} />
          <Row k="Transportes/día" v={fmt(anticipo.transportes_dia)} />
          <Row k="Imprevistos/día" v={fmt(anticipo.imprevistos_dia)} />
          <Row k="Representación/día" v={fmt(anticipo.representacion_dia)} />
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div className="bg-blue-50 rounded-xl p-3">
            <p className="text-[10px] text-slate-500">Presupuesto total</p>
            <p className="text-sm font-bold">{fmt(parseFloat(anticipo.presupuesto_total))}</p>
          </div>
          <div className="bg-emerald-50 rounded-xl p-3">
            <p className="text-[10px] text-slate-500">Anticipo solicitado</p>
            <p className="text-sm font-extrabold text-emerald-700">{fmt(parseFloat(anticipo.anticipo_total))}</p>
          </div>
        </div>

        {anticipo.observaciones && (
          <div className="bg-amber-50 border border-amber-200 rounded-xl p-3">
            <p className="text-[10px] font-bold text-amber-700">Observaciones</p>
            <p className="text-xs text-amber-900 mt-1">{anticipo.observaciones}</p>
          </div>
        )}

        <ApprovalActions
          disabled={!canAct}
          onApprove={(c) => onAction('aprobar', c)}
          onReject={(c) => onAction('rechazar', c)}
        />
      </div>
    </Modal>
  );
}

// Acciones del REVISOR (asistente de gerencia / control interno / gerentes):
// marcar la legalización como revisada o devolverla con comentario.
function ReviewActions({ onReview, onReturn, pendingCount = 0, titulo = 'Revisión de facturas' }) {
  const [showReturnForm, setShowReturnForm] = useState(false);
  const [comentarios, setComentarios] = useState('');
  const [loading, setLoading] = useState(false);

  const handleReview = async () => {
    if (pendingCount > 0 && !confirm(`Quedan ${pendingCount} factura(s) sin validar. ¿Marcar la legalización como revisada de todas formas?`)) return;
    setLoading(true);
    try { await onReview(comentarios); } finally { setLoading(false); }
  };
  const handleReturn = async () => {
    if (!comentarios.trim()) {
      alert('Debes incluir un comentario explicando qué debe corregir el colaborador.');
      return;
    }
    setLoading(true);
    try { await onReturn(comentarios); } finally { setLoading(false); }
  };

  return (
    <div className="space-y-2 border-t border-slate-100 pt-3">
      <p className="text-[10px] font-bold text-violet-600 uppercase tracking-wide flex items-center gap-1"><ClipboardCheck size={12} /> {titulo}</p>
      {showReturnForm ? (
        <div className="bg-red-50 border border-red-200 rounded-xl p-3">
          <label className="text-xs font-semibold text-red-700 mb-1 block">Mensaje para el colaborador: ¿qué debe corregir? (obligatorio)</label>
          <textarea value={comentarios} onChange={e => setComentarios(e.target.value)} rows={3}
            placeholder="Explica qué facturas están mal o qué falta corregir..."
            className="w-full border border-red-200 rounded-lg p-2 text-sm bg-white" />
        </div>
      ) : (
        <textarea value={comentarios} onChange={e => setComentarios(e.target.value)} rows={2}
          placeholder="Comentario opcional de la revisión..."
          className="w-full border border-slate-200 rounded-lg p-2 text-xs bg-white" />
      )}
      <div className="flex gap-2">
        {showReturnForm ? (
          <>
            <button onClick={() => setShowReturnForm(false)} className="btn-outline flex-1 !py-2.5 !text-xs">Cancelar</button>
            <button onClick={handleReturn} disabled={loading} className="flex-1 py-2.5 rounded-xl text-xs font-bold bg-red-500 text-white hover:bg-red-600 disabled:opacity-50 flex items-center justify-center gap-1">
              <XCircle size={14} /> {loading ? 'Devolviendo...' : 'Confirmar devolución'}
            </button>
          </>
        ) : (
          <>
            <button onClick={() => setShowReturnForm(true)} className="flex-1 py-2.5 rounded-xl text-xs font-bold border border-red-300 text-red-600 bg-white hover:bg-red-50 flex items-center justify-center gap-1">
              <XCircle size={14} /> Pedir cambios
            </button>
            <button onClick={handleReview} disabled={loading} className="flex-1 py-2.5 rounded-xl text-xs font-bold bg-violet-500 text-white hover:bg-violet-600 disabled:opacity-50 flex items-center justify-center gap-1">
              <ClipboardCheck size={14} /> {loading ? 'Guardando...' : 'Marcar revisada'}
            </button>
          </>
        )}
      </div>
    </div>
  );
}

function LegalizacionReview({ legalizacion, onClose, onAction, canAct, canReview: puedeRevisar, onReviewAction }) {
  // Cada quien con su marca: la asistente pone "Revisado" y el gerente que
  // aprueba pone "Aprobado". Si el usuario puede aprobar, ve solo lo suyo.
  const canReview = puedeRevisar && !canAct;
  let extra = {};
  try { extra = JSON.parse(legalizacion.observaciones_imprevistos || '{}'); } catch {}
  // Copia local de los gastos para reflejar la validación de facturas al instante
  const [expenses, setExpenses] = useState(legalizacion.expenses || []);
  const [validating, setValidating] = useState(null);

  const toggleValidado = async (exp) => {
    setValidating(exp.id);
    try {
      const { data } = await expenseAPI.validate(exp.id, !exp.validado);
      setExpenses(prev => prev.map(e => (e.id === exp.id ? { ...e, validado: data.validado } : e)));
    } catch (err) {
      alert(err.response?.data?.error || 'Error al validar la factura');
    } finally {
      setValidating(null);
    }
  };

  // Visto bueno "Aprobado" del gerente, factura por factura
  const [approving, setApproving] = useState(null);
  const toggleAprobado = async (exp) => {
    setApproving(exp.id);
    try {
      const { data } = await expenseAPI.approve(exp.id, !exp.aprobado);
      setExpenses(prev => prev.map(e => (e.id === exp.id ? { ...e, aprobado: data.aprobado } : e)));
    } catch (err) {
      alert(err.response?.data?.error || 'Error al aprobar la factura');
    } finally {
      setApproving(null);
    }
  };

  const pendingCount = expenses.filter(e => !e.validado).length;
  const sinAprobar = expenses.filter(e => !e.aprobado).length;

  const descargar = async (tipo) => {
    try {
      const { data } = tipo === 'pdf'
        ? await reportAPI.downloadLegalizacionPdf(legalizacion.id)
        : await reportAPI.downloadLegalizacionExcel(legalizacion.id);
      const url = URL.createObjectURL(data);
      const a = document.createElement('a');
      a.href = url;
      a.download = `Legalizacion_${legalizacion.id}.${tipo === 'pdf' ? 'pdf' : 'xlsx'}`;
      a.click();
      URL.revokeObjectURL(url);
    } catch { alert('Error al descargar'); }
  };

  return (
    <Modal title={`Legalización #${legalizacion.id}`} onClose={onClose}>
      <div className="space-y-3">
        <div className="bg-slate-50 rounded-xl p-3">
          <div className="flex items-center gap-2 text-sm font-bold mb-1"><User size={14} /> {legalizacion.User?.nombre}</div>
          <p className="text-xs text-slate-500">{legalizacion.User?.zona}</p>
          <div className="mt-2 flex gap-2">
            <StatusBadge status={legalizacion.estado} flujo />
            <span className={`text-[10px] font-bold px-2 py-0.5 rounded ${extra.tipo === 'local' ? 'bg-blue-100 text-blue-700' : 'bg-amber-100 text-amber-700'}`}>
              {extra.tipo === 'local' ? 'Local' : 'Viaje'}
            </span>
          </div>
          <MensajeRevisor obs={legalizacion.ultima_observacion} estado={legalizacion.estado} />
        </div>

        <div className="flex gap-2">
          <button onClick={() => descargar('pdf')} className="flex-1 py-2 rounded-xl text-[11px] font-bold border border-red-200 text-red-600 bg-white hover:bg-red-50 flex items-center justify-center gap-1">
            <Download size={13} /> PDF firmado
          </button>
          <button onClick={() => descargar('excel')} className="flex-1 py-2 rounded-xl text-[11px] font-bold border border-colsein-200 text-colsein-600 bg-white hover:bg-colsein-50 flex items-center justify-center gap-1">
            <Download size={13} /> Excel
          </button>
        </div>

        {legalizacion.TravelRequest && (
          <div className="bg-amber-50 border border-amber-200 rounded-xl p-3">
            <p className="text-[10px] font-bold text-amber-700">Anticipo vinculado</p>
            <p className="text-xs">{legalizacion.TravelRequest.consecutivo} — {legalizacion.TravelRequest.ciudad_destino}</p>
          </div>
        )}

        {legalizacion.ciudades_visitadas && (
          <div>
            <p className="text-xs font-bold text-slate-700 mb-1">Ciudades visitadas</p>
            <p className="text-xs text-slate-600">{legalizacion.ciudades_visitadas}</p>
          </div>
        )}

        {extra.motivo && (
          <div>
            <p className="text-xs font-bold text-slate-700 mb-1">Motivo</p>
            <p className="text-xs text-slate-600">{extra.motivo}</p>
          </div>
        )}

        <div className="grid grid-cols-2 gap-2">
          <div className="bg-blue-50 rounded-xl p-3">
            <p className="text-[10px] text-slate-500">Gasto real</p>
            <p className="text-sm font-extrabold">{fmt(parseFloat(legalizacion.gasto_real_total || 0))}</p>
          </div>
          <div className="bg-violet-50 rounded-xl p-3">
            <p className="text-[10px] text-slate-500">Anticipo</p>
            <p className="text-sm font-bold">{fmt(parseFloat(legalizacion.valor_anticipo || 0))}</p>
          </div>
          {parseFloat(legalizacion.pago_favor_empresa || 0) > 0 && (
            <div className="bg-red-50 rounded-xl p-3 col-span-2">
              <p className="text-[10px] text-slate-500">Debe devolver a la empresa</p>
              <p className="text-sm font-bold text-red-700">{fmt(parseFloat(legalizacion.pago_favor_empresa))}</p>
            </div>
          )}
          {parseFloat(legalizacion.pago_favor_empleado || 0) > 0 && (
            <div className="bg-emerald-50 rounded-xl p-3 col-span-2">
              <p className="text-[10px] text-slate-500">Reembolsar al empleado</p>
              <p className="text-sm font-bold text-emerald-700">{fmt(parseFloat(legalizacion.pago_favor_empleado))}</p>
            </div>
          )}
        </div>

        <div>
          <div className="flex items-center justify-between mb-2">
            <p className="text-xs font-bold">Gastos ({expenses.length})</p>
            <span className="text-[10px] font-bold text-slate-500 text-right">
              {expenses.length - pendingCount}/{expenses.length} revisadas · {expenses.length - sinAprobar}/{expenses.length} aprobadas
            </span>
          </div>
          <div className="space-y-2 max-h-[40vh] overflow-auto">
            {expenses.map(exp => (
              <div key={exp.id} className={`border rounded-xl p-3 ${exp.validado && exp.aprobado ? 'border-emerald-300 bg-emerald-50/60' : 'border-slate-200'}`}>
                <div className="flex justify-between mb-1">
                  <p className="text-xs font-bold capitalize flex items-center gap-1">
                    {exp.categoria}
                  </p>
                  <p className="text-sm font-extrabold text-colsein-600">{fmt(parseFloat(exp.valor || 0))}</p>
                </div>
                <p className="text-[10px] text-slate-500">{dateStr(exp.fecha)} · {exp.establecimiento || 'Sin establecimiento'}</p>
                {exp.nit_establecimiento && <p className="text-[10px] text-slate-400">NIT: {exp.nit_establecimiento}</p>}
                {exp.numero_factura && <p className="text-[10px] text-slate-400">Factura: {exp.numero_factura}</p>}
                {exp.observaciones && <p className="text-[10px] text-amber-700 mt-0.5">Obs.: {exp.observaciones}</p>}
                <div className="mt-1.5"><VistosBuenos validado={exp.validado} aprobado={exp.aprobado} /></div>
                <div className="mt-2 flex items-end justify-between gap-2">
                  {exp.imagen_url
                    ? <ImageThumb src={exp.imagen_url} alt={exp.categoria} />
                    : <span className="text-[10px] text-red-500">Sin soporte adjunto</span>}
                  <div className="flex flex-col gap-1 shrink-0">
                    {/* Asistente de gerencia: marca la factura como bien registrada */}
                    {canReview && (
                      <button onClick={() => toggleValidado(exp)} disabled={validating === exp.id}
                        className={`px-2.5 py-1.5 rounded-lg text-[10px] font-bold flex items-center gap-1 border transition-colors disabled:opacity-50 ${exp.validado
                          ? 'bg-emerald-500 border-emerald-500 text-white hover:bg-emerald-600'
                          : 'bg-white border-slate-300 text-slate-600 hover:bg-emerald-50 hover:border-emerald-300'}`}>
                        <Check size={12} /> {exp.validado ? 'Revisado' : 'Marcar revisado'}
                      </button>
                    )}
                    {/* Gerente que aprueba: visto bueno de la factura */}
                    {canAct && (
                      <button onClick={() => toggleAprobado(exp)} disabled={approving === exp.id}
                        className={`px-2.5 py-1.5 rounded-lg text-[10px] font-bold flex items-center gap-1 border transition-colors disabled:opacity-50 ${exp.aprobado
                          ? 'bg-emerald-500 border-emerald-500 text-white hover:bg-emerald-600'
                          : 'bg-white border-slate-300 text-slate-600 hover:bg-emerald-50 hover:border-emerald-300'}`}>
                        <CheckCircle size={12} /> {exp.aprobado ? 'Aprobado' : 'Aprobar factura'}
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>

        {canReview && (
          <ReviewActions
            pendingCount={pendingCount}
            onReview={(c) => onReviewAction('revisar', c)}
            onReturn={(c) => onReviewAction('rechazar', c)}
          />
        )}

        {/* La aprobación final solo se muestra a quien puede darla; si el usuario
            es revisor (asistente de gerencia) se ocultan los botones de aprobar. */}
        {(canAct || !canReview) && (
          <>
            {canAct && (
              <p className="text-[10px] text-slate-500">
                Al <strong>aprobar la legalización</strong>, todas sus facturas quedan marcadas como <strong>Aprobado</strong>. Si algo está mal, usa <strong>Pedir cambios</strong>: el colaborador verá tu mensaje, podrá corregir y te la reenviará.
              </p>
            )}
            <ApprovalActions
              devolver
              disabled={!canAct}
              onApprove={(c) => onAction('aprobar', c)}
              onReject={(c) => onAction('rechazar', c)}
            />
          </>
        )}
      </div>
    </Modal>
  );
}

function Row({ k, v }) {
  return (
    <div className="flex justify-between text-xs">
      <span className="text-slate-500">{k}</span>
      <span className="font-bold">{v}</span>
    </div>
  );
}

function Modal({ title, children, onClose }) {
  return (
    <>
      <div className="fixed inset-0 bg-black/50 z-[80]" onClick={onClose} />
      <div className="fixed inset-0 z-[90] bg-white flex flex-col sm:inset-auto sm:top-1/2 sm:left-1/2 sm:-translate-x-1/2 sm:-translate-y-1/2 sm:w-full sm:max-w-md sm:max-h-[92vh] sm:rounded-3xl sm:shadow-2xl overflow-hidden">
        <div className="shrink-0 bg-white border-b border-slate-100 p-4 flex items-center justify-between">
          <h3 className="text-sm font-bold">{title}</h3>
          <button onClick={onClose} className="text-slate-400 p-1"><X size={22} /></button>
        </div>
        <div className="flex-1 min-h-0 overflow-y-auto p-4">{children}</div>
      </div>
    </>
  );
}

export default function AprobacionesPage() {
  const { user } = useAuth();
  const [tab, setTab] = useState('legalizaciones');
  const [items, setItems] = useState({ kilometrajes: [], anticipos: [], legalizaciones: [], autorizaciones: [] });
  const [loading, setLoading] = useState(false);
  const [reviewing, setReviewing] = useState(null);

  const esAutorizador = ['gerente_ventas', 'gerente_aveva', 'gerente_general', 'presidente'].includes(user?.rol);

  const APROBADORES = ['lider_regional', 'gerente_ventas', 'gerente_aveva', 'gerente_general', 'presidente'];
  const GERENTES = ['gerente_ventas', 'gerente_general', 'gerente_aveva'];
  // Roles que REVISAN legalizaciones (validan facturas y marcan `revisado`):
  // réplica de REVISORES del backend (roles.js) + presidente (superusuario).
  const REVISORES = ['asistente_gerencia', ...GERENTES, 'control_interno', 'presidente'];

  // Réplica de la regla de jerarquía del backend (roles.js → puedeAprobar)
  const puedeAprobar = (rol, emisor) => {
    if (emisor === 'presidente') return false;
    if (GERENTES.includes(emisor)) return rol === 'presidente';
    if (emisor === 'administrador') return ['gerente_general', 'presidente'].includes(rol);
    if (emisor === 'desarrollador_aveva') return ['gerente_aveva', 'presidente'].includes(rol);
    if (rol === 'gerente_aveva') return false; // el gerente AVEVA solo aprueba a su línea
    return APROBADORES.includes(rol);
  };

  const canApproveItem = (item) => {
    const rol = user?.rol;
    // Administrador, control interno y contabilidad: solo lectura/auditoría, no aprueban
    if (!APROBADORES.includes(rol)) return false;

    // Nadie aprueba sus propias solicitudes
    const emisorId = item.user_id ?? item.User?.id;
    if (emisorId === user?.id) return false;

    if (!puedeAprobar(rol, item.User?.rol)) return false;

    if (tab === 'legalizaciones') return ['enviado', 'revisado'].includes(item.estado);
    if (tab === 'kilometrajes') {
      if (rol === 'lider_regional') return item.estado === 'enviado';
      return ['enviado', 'revisado'].includes(item.estado);
    }
    return item.estado === 'enviado'; // anticipos
  };

  // ¿Puede el usuario REVISAR esta legalización (validar facturas, marcar `revisado`)?
  const canReviewItem = (item) => {
    if (!['legalizaciones', 'kilometrajes'].includes(tab)) return false;
    if (!REVISORES.includes(user?.rol)) return false;
    const emisorId = item.user_id ?? item.User?.id;
    if (emisorId === user?.id) return false; // nadie revisa lo suyo
    return ['enviado', 'revisado'].includes(item.estado);
  };

  // ¿Puede el usuario decidir una solicitud de autorización (taxi / gasto especial / modificación)?
  const canDecideAutorizacion = (sol) => {
    if (!esAutorizador) return false;
    if (sol.user_id === user?.id) return false; // nadie se autoriza a sí mismo
    return puedeAprobar(user?.rol, sol.User?.rol);
  };

  const load = async () => {
    setLoading(true);
    try {
      const [km, ant, leg, autoriz] = await Promise.all([
        kmAPI.getPending().catch(() => ({ data: [] })),
        anticipoAPI.pending().catch(() => ({ data: [] })),
        legalizationAPI.pending().catch(() => ({ data: [] })),
        esAutorizador ? authorizationAPI.pending().catch(() => ({ data: [] })) : Promise.resolve({ data: [] }),
      ]);
      setItems({ kilometrajes: km.data, anticipos: ant.data, legalizaciones: leg.data, autorizaciones: autoriz.data });
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { load(); }, []);

  const handleAction = async (action, comentarios) => {
    if (!reviewing) return;
    try {
      if (reviewing.type === 'kilometraje') {
        await kmAPI.approveReport(reviewing.data.id, action, comentarios);
      } else if (reviewing.type === 'anticipo') {
        await anticipoAPI.approve(reviewing.data.id, action, comentarios);
      } else {
        await legalizationAPI.approve(reviewing.data.id, action, comentarios);
      }
      setReviewing(null);
      await load();
    } catch (err) {
      alert(err.response?.data?.error || 'Error al procesar');
    }
  };

  const handleReviewAction = async (action, comentarios) => {
    if (!reviewing) return;
    try {
      if (reviewing.type === 'kilometraje') await kmAPI.reviewReport(reviewing.data.id, action, comentarios);
      else await legalizationAPI.review(reviewing.data.id, action, comentarios);
      setReviewing(null);
      await load();
    } catch (err) {
      alert(err.response?.data?.error || 'Error al procesar la revisión');
    }
  };

  const decidirAutorizacion = async (id, action, comentarios) => {
    try {
      await authorizationAPI.decide(id, action, comentarios);
      await load();
    } catch (err) {
      alert(err.response?.data?.error || 'Error al procesar la autorización');
    }
  };

  const counts = {
    kilometrajes: items.kilometrajes.filter(r => ['enviado', 'revisado'].includes(r.estado)).length,
    anticipos: items.anticipos.filter(r => r.estado === 'enviado').length,
    legalizaciones: items.legalizaciones.filter(r => ['enviado', 'revisado'].includes(r.estado)).length,
    autorizaciones: items.autorizaciones.filter(r => r.estado === 'pendiente').length,
  };

  const TABS = [
    { id: 'legalizaciones', label: 'Legalizaciones', icon: FileText },
    { id: 'kilometrajes', label: 'Kilometraje', icon: Route },
    { id: 'anticipos', label: 'Anticipos', icon: Briefcase },
    ...(esAutorizador ? [{ id: 'autorizaciones', label: 'Autorizaciones', icon: Bell }] : []),
  ];

  return (
    <>
      <div className="px-4 mb-3">
        <h2 className="text-lg font-extrabold mb-1">Aprobaciones</h2>
        <p className="text-xs text-slate-400">Revisa y autoriza las solicitudes pendientes</p>
      </div>

      <div className="px-4 mb-3 flex gap-1.5 overflow-x-auto">
        {TABS.map(t => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            className={`flex-1 py-2 rounded-xl text-[11px] font-bold flex items-center justify-center gap-1 relative ${tab === t.id ? 'bg-colsein-500 text-white' : 'bg-white text-slate-500 border border-slate-200'}`}
          >
            <t.icon size={12} />
            {t.label}
            {counts[t.id] > 0 && (
              <span className={`min-w-[18px] h-[18px] rounded-full text-[9px] font-extrabold flex items-center justify-center px-1 ${tab === t.id ? 'bg-white text-colsein-600' : 'bg-red-500 text-white'}`}>
                {counts[t.id]}
              </span>
            )}
          </button>
        ))}
      </div>

      <div className="px-4">
        {loading && <p className="text-center text-xs text-slate-400 py-8">Cargando...</p>}

        {!loading && tab === 'legalizaciones' && (
          items.legalizaciones.length === 0
            ? <p className="text-center text-xs text-slate-400 py-12">No hay legalizaciones para revisar.</p>
            : items.legalizaciones.map(leg => {
                let extra = {};
                try { extra = JSON.parse(leg.observaciones_imprevistos || '{}'); } catch {}
                return (
                  <button key={leg.id} onClick={() => setReviewing({ type: 'legalizacion', data: leg })}
                    className="w-full text-left card mb-2 hover:bg-slate-50">
                    <div className="flex justify-between items-start">
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2">
                          <p className="text-sm font-bold">Legalización #{leg.id}</p>
                          <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded ${extra.tipo === 'local' ? 'bg-blue-100 text-blue-700' : 'bg-amber-100 text-amber-700'}`}>
                            {extra.tipo === 'local' ? 'Local' : 'Viaje'}
                          </span>
                        </div>
                        <p className="text-xs text-slate-500 mt-0.5">{leg.User?.nombre}</p>
                        <p className="text-[10px] text-slate-400">{leg.expenses?.length || 0} gasto(s) · {dateStr(leg.created_at)}</p>
                      </div>
                      <div className="text-right">
                        <StatusBadge status={leg.estado} flujo />
                        <p className="text-sm font-extrabold text-colsein-600 mt-1">{fmt(parseFloat(leg.gasto_real_total || 0))}</p>
                        <p className="text-[10px] text-slate-400 flex items-center gap-1 justify-end mt-0.5"><Eye size={10} /> Revisar</p>
                      </div>
                    </div>
                  </button>
                );
              })
        )}

        {!loading && tab === 'kilometrajes' && (
          items.kilometrajes.length === 0
            ? <p className="text-center text-xs text-slate-400 py-12">No hay reportes de kilometraje para revisar.</p>
            : items.kilometrajes.map(report => (
                <button key={report.id} onClick={() => setReviewing({ type: 'kilometraje', data: report })}
                  className="w-full text-left card mb-2 hover:bg-slate-50">
                  <div className="flex justify-between items-start">
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-bold">Kilometraje · {monthName(report.periodo_mes - 1)} {report.periodo_anio}</p>
                      <p className="text-xs text-slate-500 mt-0.5">{report.User?.nombre}</p>
                      <p className="text-[10px] text-slate-400">{report.entries?.length || 0} registros · {parseFloat(report.total_km || 0)} km</p>
                    </div>
                    <div className="text-right">
                      <StatusBadge status={report.estado} flujo />
                      <p className="text-sm font-extrabold text-colsein-600 mt-1">{fmt(parseFloat(report.valor_total || 0))}</p>
                      <p className="text-[10px] text-slate-400 flex items-center gap-1 justify-end mt-0.5"><Eye size={10} /> Revisar</p>
                    </div>
                  </div>
                </button>
              ))
        )}

        {!loading && tab === 'anticipos' && (
          items.anticipos.length === 0
            ? <p className="text-center text-xs text-slate-400 py-12">No hay anticipos para revisar.</p>
            : items.anticipos.map(ant => (
                <button key={ant.id} onClick={() => setReviewing({ type: 'anticipo', data: ant })}
                  className="w-full text-left card mb-2 hover:bg-slate-50">
                  <div className="flex justify-between items-start">
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-bold">{ant.consecutivo} — {ant.ciudad_destino}</p>
                      <p className="text-xs text-slate-500 mt-0.5">{ant.User?.nombre}</p>
                      <p className="text-[10px] text-slate-400">{dateStr(ant.fecha_ida)} → {dateStr(ant.fecha_regreso)}</p>
                    </div>
                    <div className="text-right">
                      <StatusBadge status={ant.estado} />
                      <p className="text-sm font-extrabold text-colsein-600 mt-1">{fmt(parseFloat(ant.anticipo_total || 0))}</p>
                      <p className="text-[10px] text-slate-400 flex items-center gap-1 justify-end mt-0.5"><Eye size={10} /> Revisar</p>
                    </div>
                  </div>
                </button>
              ))
        )}

        {!loading && tab === 'autorizaciones' && (
          items.autorizaciones.filter(a => a.estado === 'pendiente').length === 0
            ? <p className="text-center text-xs text-slate-400 py-12">No hay solicitudes de autorización pendientes.</p>
            : items.autorizaciones.filter(a => a.estado === 'pendiente').map(sol => (
                <div key={sol.id} className="card mb-2">
                  <div className="flex justify-between items-start mb-2">
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-bold flex items-center gap-1">
                        <Bell size={13} className="text-violet-500" /> {sol.concepto}
                        {sol.tipo === 'modificacion' && (
                          <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-amber-100 text-amber-700 shrink-0">Modificación</span>
                        )}
                      </p>
                      <p className="text-xs text-slate-500 mt-0.5">{sol.User?.nombre} · {sol.User?.zona}</p>
                      {sol.detalle && <p className="text-[10px] text-slate-400 mt-0.5">{sol.detalle}</p>}
                    </div>
                    {parseFloat(sol.monto) > 0 && <p className="text-sm font-extrabold text-colsein-600 shrink-0 ml-2">{fmt(parseFloat(sol.monto))}</p>}
                  </div>
                  {canDecideAutorizacion(sol) ? (
                    <div className="flex gap-2">
                      <button onClick={() => { const c = prompt('Motivo del rechazo (obligatorio):'); if (c && c.trim()) decidirAutorizacion(sol.id, 'rechazar', c.trim()); }}
                        className="flex-1 py-2 rounded-xl text-xs font-bold border border-red-300 text-red-600 bg-white hover:bg-red-50 flex items-center justify-center gap-1">
                        <XCircle size={14} /> Rechazar
                      </button>
                      <button onClick={() => decidirAutorizacion(sol.id, 'autorizar', '')}
                        className="flex-1 py-2 rounded-xl text-xs font-bold bg-emerald-500 text-white hover:bg-emerald-600 flex items-center justify-center gap-1">
                        <CheckCircle size={14} /> Autorizar
                      </button>
                    </div>
                  ) : (
                    <p className="text-[10px] text-slate-400 text-center py-1">
                      {sol.user_id === user?.id ? 'Tu propia solicitud: la autoriza otro nivel' : 'Esta solicitud la autoriza otro nivel de la jerarquía'}
                    </p>
                  )}
                </div>
              ))
        )}
      </div>

      {reviewing?.type === 'kilometraje' && (
        <KilometrajeReview report={reviewing.data} onClose={() => setReviewing(null)} onAction={handleAction} canAct={canApproveItem(reviewing.data)}
          canReview={canReviewItem(reviewing.data)} onReviewAction={handleReviewAction} />
      )}
      {reviewing?.type === 'anticipo' && (
        <AnticipoReview anticipo={reviewing.data} onClose={() => setReviewing(null)} onAction={handleAction} canAct={canApproveItem(reviewing.data)} />
      )}
      {reviewing?.type === 'legalizacion' && (
        <LegalizacionReview legalizacion={reviewing.data} onClose={() => setReviewing(null)} onAction={handleAction} canAct={canApproveItem(reviewing.data)}
          canReview={canReviewItem(reviewing.data)} onReviewAction={handleReviewAction} />
      )}
    </>
  );
}
