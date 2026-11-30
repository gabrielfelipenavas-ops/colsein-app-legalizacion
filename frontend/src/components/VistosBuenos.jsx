import { CheckCircle, Circle } from 'lucide-react';

// Las dos marcas de cada factura antes de pasar a contabilidad:
//  - "Revisado": la asistente de gerencia verificó que la factura esté bien registrada.
//  - "Aprobado": el gerente que aprueba la legalización dio su visto bueno.
// En verde cuando están puestas; en gris cuando faltan.
export default function VistosBuenos({ validado, aprobado, size = 'sm' }) {
  const txt = size === 'xs' ? 'text-[9px] px-1.5 py-0.5' : 'text-[10px] px-2 py-0.5';
  const ico = size === 'xs' ? 10 : 12;
  const Pill = ({ ok, label, title }) => (
    <span title={title} className={`inline-flex items-center gap-1 rounded-full font-bold border ${txt} ${ok
      ? 'bg-emerald-500 border-emerald-500 text-white'
      : 'bg-white border-slate-200 text-slate-400'}`}>
      {ok ? <CheckCircle size={ico} /> : <Circle size={ico} />} {label}
    </span>
  );
  return (
    <span className="inline-flex items-center gap-1 flex-wrap">
      <Pill ok={!!validado} label="Revisado" title={validado ? 'Revisada por la asistente de gerencia' : 'Pendiente de revisión de la asistente de gerencia'} />
      <Pill ok={!!aprobado} label="Aprobado" title={aprobado ? 'Aprobada por el gerente' : 'Pendiente de aprobación del gerente'} />
    </span>
  );
}
