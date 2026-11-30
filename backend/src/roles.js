// Definición central de roles y reglas de autorización del sistema.
// Jerarquía (de mayor a menor):
//   presidente  → audita/autoriza a los gerentes (ventas, general y AVEVA)
//   gerente_general → administra el sistema y audita; NO aprueba solicitudes
//   gerente_ventas (gerente comercial) · control_interno · contabilidad · administrador
//   lider_regional → comercial
// Línea AVEVA (independiente de la gerencia general):
//   presidente → gerente_aveva → desarrollador_aveva
// El ADMINISTRADOR es operativo (gestiona usuarios/config) y NO autoriza solicitudes.

const ROLES = {
  COMERCIAL: 'comercial',
  LIDER: 'lider_regional',
  GERENTE_VENTAS: 'gerente_ventas',
  CONTROL_INTERNO: 'control_interno',
  ADMIN: 'administrador',
  CONTABILIDAD: 'contabilidad',
  GERENTE_GENERAL: 'gerente_general',
  PRESIDENTE: 'presidente',
  GERENTE_AVEVA: 'gerente_aveva',
  DESARROLLADOR_AVEVA: 'desarrollador_aveva',
  ASISTENTE_GERENCIA: 'asistente_gerencia',
};

// Roles que dan la APROBACIÓN FINAL: solo el gerente de ventas (comercial), el
// gerente AVEVA y el presidente — y solo a quienes están bajo su mando en el
// organigrama (users.jefe_id; ver services/equipo.js). El líder regional y el
// gerente general NO aprueban.
const APROBADORES = [ROLES.GERENTE_VENTAS, ROLES.GERENTE_AVEVA, ROLES.PRESIDENTE];

// Roles de gerencia: todo lo que envíen SOLO lo autoriza el presidente.
const GERENTES = [ROLES.GERENTE_VENTAS, ROLES.GERENTE_GENERAL, ROLES.GERENTE_AVEVA];

// Roles que pueden VER/descargar documentos de otros empleados. El líder
// regional y los gerentes de ventas/AVEVA solo ven a su equipo (los que
// tienen debajo en el organigrama); gerencia general, presidencia, auditoría,
// contabilidad, administrador y asistente de gerencia ven todo.
const VISORES = [ROLES.LIDER, ...GERENTES, ROLES.PRESIDENTE, ROLES.CONTROL_INTERNO, ROLES.CONTABILIDAD, ROLES.ADMIN, ROLES.ASISTENTE_GERENCIA];

// Roles con vista limitada a su equipo del organigrama
const CON_EQUIPO = [ROLES.LIDER, ROLES.GERENTE_VENTAS, ROLES.GERENTE_AVEVA];

// Roles que pueden REVISAR legalizaciones y kilometraje (validar facturas,
// marcar `revisado` o devolver para corrección), sin dar la aprobación final:
// la asistente de gerencia, el líder regional (solo su equipo), los gerentes
// y control interno. El presidente pasa cualquier control de rol.
const REVISORES = [ROLES.ASISTENTE_GERENCIA, ROLES.LIDER, ...GERENTES, ROLES.CONTROL_INTERNO];

// Autorizan taxis por app, gastos especiales y modificaciones: los mismos que aprueban.
const AUTORIZADORES_ESPECIALES = APROBADORES;

// Roles con facultades administrativas del sistema: gestionar usuarios,
// organigrama y configuración.
const ADMIN_SISTEMA = [ROLES.ADMIN, ROLES.GERENTE_GENERAL, ROLES.PRESIDENTE];

// ¿Puede el ROL `aprobadorRol` aprobar lo enviado por alguien con `emisorRol`?
// (Regla por rol; además el emisor debe estar bajo el mando del aprobador en
// el organigrama — eso lo verifica services/equipo.js.)
//   - El presidente no requiere autorización de nadie (sus envíos se aprueban solos).
//   - Lo que envía un gerente (ventas, general o AVEVA) SOLO lo autoriza el presidente.
//   - Lo demás lo aprueba un gerente de ventas / gerente AVEVA / presidente.
function puedeAprobar(aprobadorRol, emisorRol) {
  if (emisorRol === ROLES.PRESIDENTE) return false;
  if (!APROBADORES.includes(aprobadorRol)) return false;
  if (GERENTES.includes(emisorRol)) return aprobadorRol === ROLES.PRESIDENTE;
  return true;
}

// Respaldo por rol de a quién se dirige una solicitud (cuando el organigrama
// no define jefe). El presidente no requiere autorización → lista vacía.
function aprobadoresDe(emisorRol) {
  if (emisorRol === ROLES.PRESIDENTE) return [];
  if (GERENTES.includes(emisorRol)) return [ROLES.PRESIDENTE];
  if (emisorRol === ROLES.DESARROLLADOR_AVEVA) return [ROLES.GERENTE_AVEVA];
  return [ROLES.GERENTE_VENTAS];
}

module.exports = { ROLES, APROBADORES, GERENTES, VISORES, CON_EQUIPO, REVISORES, AUTORIZADORES_ESPECIALES, ADMIN_SISTEMA, puedeAprobar, aprobadoresDe };
