import { MessageSquareWarning, MessageSquare } from 'lucide-react';
import { dateStr } from '../utils/helpers';

const ROLES = {
  asistente_gerencia: 'Asistente de gerencia', gerente_ventas: 'Gerente de ventas', gerente_general: 'Gerente general',
  gerente_aveva: 'Gerente AVEVA', presidente: 'Presidente', lider_regional: 'Líder regional', control_interno: 'Control interno',
};

// Último mensaje que dejó el revisor / gerente sobre una legalización o un
// reporte de kilometraje. Si fue devuelto, se resalta en rojo con lo que hay
// que corregir y el recordatorio de volver a enviarlo.
export default function MensajeRevisor({ obs, estado, queCorregir = 'los gastos' }) {
  if (!obs?.comentarios) return null;
  const devuelto = estado === 'rechazado';
  const quien = [obs.por, ROLES[obs.rol]].filter(Boolean).join(' · ');
  return (
    <div className={`mt-2 rounded-xl p-2.5 text-left border ${devuelto ? 'bg-red-50 border-red-200' : 'bg-slate-50 border-slate-200'}`}>
      <p className={`text-[10px] font-bold uppercase tracking-wide flex items-center gap-1 ${devuelto ? 'text-red-700' : 'text-slate-500'}`}>
        {devuelto ? <MessageSquareWarning size={12} /> : <MessageSquare size={12} />}
        {devuelto ? 'Te pidieron cambios' : 'Comentario del revisor'}
      </p>
      <p className={`text-xs mt-1 whitespace-pre-wrap ${devuelto ? 'text-red-900 font-semibold' : 'text-slate-700'}`}>“{obs.comentarios}”</p>
      <p className="text-[10px] text-slate-500 mt-1">{quien}{obs.fecha ? ` · ${dateStr(obs.fecha)}` : ''}</p>
      {devuelto && (
        <p className="text-[10px] text-red-700 mt-1.5">
          Corrige {queCorregir} y vuelve a <strong>Enviar</strong>. Quedará aprobado cuando el gerente lo revise de nuevo y lo apruebe.
        </p>
      )}
    </div>
  );
}
