'use strict';
// ── Equipo de un líder regional ──
// Un líder regional SOLO ve, descarga y aprueba lo de su equipo (y lo suyo):
//   1) los colaboradores que lo tienen asignado como líder (users.lider_regional_id), y
//   2) los colaboradores de sus zonas. Un líder puede liderar varias zonas:
//      el de Bogotá también lidera Santander, y el de Antioquia también el
//      Eje Cafetero (GRUPOS_ZONA).
// Los demás roles con visibilidad (gerencias, presidencia, auditoría,
// contabilidad, administrador, asistente de gerencia) no tienen esta
// restricción: su alcance lo definen roles.js (VISORES / puedeAprobar).
const db = require('../models');
const { ROLES, VISORES } = require('../roles');

// Zonas que comparten líder regional
const GRUPOS_ZONA = [
  ['Bogotá', 'Santander'],
  ['Antioquia', 'Eje Cafetero'],
];

// Comparación de zonas sin tildes ni mayúsculas ("Bogota" = "Bogotá")
const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase();

// Zonas (normalizadas) que lidera quien tiene la zona dada
function zonasDeLider(zona) {
  const z = norm(zona);
  if (!z) return [];
  const grupo = GRUPOS_ZONA.find((g) => g.some((x) => norm(x) === z));
  return grupo ? grupo.map(norm) : [z];
}

// ¿`miembro` pertenece al equipo del líder `lider`? (objetos con id, rol, zona, lider_regional_id)
function esDelEquipo(lider, miembro) {
  if (!lider || !miembro) return false;
  if (miembro.id === lider.id) return true;
  if (miembro.lider_regional_id && miembro.lider_regional_id === lider.id) return true;
  // Asignado explícitamente a OTRO líder: manda la asignación, no la zona
  if (miembro.lider_regional_id && miembro.lider_regional_id !== lider.id) return false;
  // Por zona solo entran los comerciales (vendedores): gerentes, otros
  // líderes, administración, etc. no son "equipo" del líder aunque compartan zona.
  if (miembro.rol !== ROLES.COMERCIAL) return false;
  return zonasDeLider(lider.zona).includes(norm(miembro.zona));
}

// IDs de los usuarios cuyos documentos puede ver `user`.
//   null  → sin restricción de equipo (no es líder regional)
//   [ids] → líder regional: él mismo + su equipo
async function idsVisibles(user) {
  if (user.rol !== ROLES.LIDER) return null;
  const todos = await db.User.findAll({ attributes: ['id', 'zona', 'lider_regional_id', 'rol'] });
  return todos.filter((u) => esDelEquipo(user, u)).map((u) => u.id);
}

// ¿Puede `user` VER un documento cuyo dueño es `ownerId`?
// El dueño siempre; un VISOR también, y si es líder regional solo los de su equipo.
async function puedeVerDe(user, ownerId) {
  if (ownerId === user.id) return true;
  if (!VISORES.includes(user.rol)) return false;
  const ids = await idsVisibles(user);
  return ids === null || ids.includes(ownerId);
}

// ¿El documento de `ownerId` está dentro del alcance de `user` para APROBAR /
// revisar? (solo agrega la restricción de equipo del líder; la jerarquía la
// decide roles.puedeAprobar)
async function enSuEquipo(user, ownerId) {
  const ids = await idsVisibles(user);
  return ids === null || ids.includes(ownerId);
}

module.exports = { GRUPOS_ZONA, zonasDeLider, esDelEquipo, idsVisibles, puedeVerDe, enSuEquipo };
