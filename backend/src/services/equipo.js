'use strict';
// ── Organigrama y equipos ──
// "Quién está bajo el mando de quién" lo define el ORGANIGRAMA: cada usuario
// tiene un jefe directo (users.jefe_id), que se ajusta en la pantalla
// Organigrama (administrador, gerente general y presidente).
//
//  - El equipo de alguien son TODOS los que tiene debajo, directa o
//    indirectamente (el equipo del gerente incluye al líder y a los
//    comerciales del líder).
//  - Líder regional y gerentes de ventas / AVEVA solo VEN lo de su equipo.
//  - La aprobación final solo la dan gerente de ventas, gerente AVEVA y
//    presidente (roles.puedeAprobar), y solo a su equipo. El presidente está
//    en la cima: puede aprobar a cualquiera.
//
// Si un usuario aún NO tiene jefe en el organigrama, se usa un jefe por
// defecto para que nada quede sin quién lo apruebe (jefesPorDefecto):
//   comercial → el líder regional de su zona (Bogotá incluye Santander;
//               Antioquia incluye Eje Cafetero); si no hay, el gerente de ventas
//   líder regional → gerente de ventas
//   desarrollador AVEVA → gerente AVEVA
//   los demás → presidente
const db = require('../models');
const { ROLES, VISORES, CON_EQUIPO, REVISORES, APROBADORES, puedeAprobar } = require('../roles');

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

const ATRIBUTOS = ['id', 'nombre', 'rol', 'zona', 'jefe_id', 'lider_regional_id', 'activo'];
const cargarUsuarios = () => db.User.findAll({ attributes: ATRIBUTOS, raw: true });

// Jefes por defecto de un usuario SIN jefe en el organigrama
function jefesPorDefecto(u, todos) {
  const activos = todos.filter((x) => x.activo && x.id !== u.id);
  const deRol = (rol) => activos.filter((x) => x.rol === rol).map((x) => x.id);
  if (u.rol === ROLES.COMERCIAL) {
    const lideres = activos.filter((x) => x.rol === ROLES.LIDER && zonasDeLider(x.zona).includes(norm(u.zona))).map((x) => x.id);
    return lideres.length ? lideres : deRol(ROLES.GERENTE_VENTAS);
  }
  if (u.rol === ROLES.LIDER) return deRol(ROLES.GERENTE_VENTAS);
  if (u.rol === ROLES.DESARROLLADOR_AVEVA) return deRol(ROLES.GERENTE_AVEVA);
  return deRol(ROLES.PRESIDENTE);
}

// Jefes directos de un usuario: el del organigrama o, si no tiene, los de defecto
function jefesDe(u, todos) {
  if (!u || u.rol === ROLES.PRESIDENTE) return [];
  if (u.jefe_id && u.jefe_id !== u.id) return [u.jefe_id];
  if (u.lider_regional_id && u.lider_regional_id !== u.id) return [u.lider_regional_id]; // dato anterior al organigrama
  return jefesPorDefecto(u, todos);
}

// Todos los que están POR ENCIMA de un usuario (jefe, jefe del jefe, ...)
function ancestros(userId, todos) {
  const porId = new Map(todos.map((u) => [u.id, u]));
  const vistos = new Set();
  let nivel = jefesDe(porId.get(userId), todos);
  while (nivel.length) {
    const siguiente = [];
    for (const id of nivel) {
      if (vistos.has(id) || id === userId) continue; // protege contra ciclos
      vistos.add(id);
      siguiente.push(...jefesDe(porId.get(id), todos));
    }
    nivel = siguiente;
  }
  return vistos;
}

// IDs de todos los que están bajo el mando de `jefeId` (directa o indirectamente)
function subordinados(jefeId, todos) {
  return todos.filter((u) => u.id !== jefeId && ancestros(u.id, todos).has(jefeId)).map((u) => u.id);
}

// IDs de los usuarios cuyos documentos puede ver `user`.
//   null  → sin restricción (gerencia general, presidencia, auditoría, etc.)
//   [ids] → líder regional / gerente de ventas / gerente AVEVA: él + su equipo
async function idsVisibles(user, todos) {
  if (!CON_EQUIPO.includes(user.rol)) return null;
  const lista = todos || await cargarUsuarios();
  return [user.id, ...subordinados(user.id, lista)];
}

// ¿Puede `user` VER un documento cuyo dueño es `ownerId`?
async function puedeVerDe(user, ownerId) {
  if (ownerId === user.id) return true;
  if (!VISORES.includes(user.rol)) return false;
  const ids = await idsVisibles(user);
  return ids === null || ids.includes(ownerId);
}

// ¿El dueño `ownerId` está bajo el mando de `user`? (roles sin restricción
// de equipo → siempre true; la regla por rol la decide roles.puedeAprobar)
async function enSuEquipo(user, ownerId) {
  const ids = await idsVisibles(user);
  return ids === null || ids.includes(ownerId);
}

// Permisos de `user` sobre los documentos de otros, para marcar cada fila de
// las listas de pendientes: devuelve (ownerId, ownerRol) => { puede_aprobar, puede_revisar }
async function permisosDe(user) {
  const ids = await idsVisibles(user);
  return (ownerId, ownerRol) => {
    const ajeno = ownerId !== user.id; // nadie aprueba ni revisa lo suyo
    const enEquipo = ids === null || ids.includes(ownerId);
    return {
      puede_aprobar: ajeno && enEquipo && puedeAprobar(user.rol, ownerRol),
      puede_revisar: ajeno && enEquipo && (REVISORES.includes(user.rol) || user.rol === ROLES.PRESIDENTE),
    };
  };
}

// A quién se le avisa cuando `emisor` envía algo para aprobación:
//  - sus jefes con facultad de aprobar (gerente de ventas / AVEVA) según el
//    organigrama; si ninguno puede (p. ej. lo envía un gerente), el presidente;
//  - opcionalmente, los líderes regionales que tiene por encima (lo revisan).
async function destinatariosDe(emisor, { lideres = false } = {}) {
  if (emisor.rol === ROLES.PRESIDENTE) return [];
  const todos = await cargarUsuarios();
  const porId = new Map(todos.map((u) => [u.id, u]));
  const arriba = [...ancestros(emisor.id, todos)].map((id) => porId.get(id)).filter((u) => u && u.activo);
  let aprobadores = arriba.filter((u) => u.rol !== ROLES.PRESIDENTE && APROBADORES.includes(u.rol) && puedeAprobar(u.rol, emisor.rol));
  if (!aprobadores.length) aprobadores = todos.filter((u) => u.activo && u.rol === ROLES.PRESIDENTE);
  const ids = new Set(aprobadores.map((u) => u.id));
  if (lideres) arriba.filter((u) => u.rol === ROLES.LIDER).forEach((u) => ids.add(u.id));
  ids.delete(emisor.id);
  return [...ids];
}

// ¿Poner a `nuevoJefeId` como jefe de `userId` crearía un ciclo? (alguien no
// puede quedar debajo de uno de sus propios subordinados). Solo mira el
// organigrama explícito (jefe_id).
function creaCiclo(userId, nuevoJefeId, todos) {
  if (!nuevoJefeId) return false;
  if (nuevoJefeId === userId) return true;
  const porId = new Map(todos.map((u) => [u.id, u]));
  let actual = porId.get(nuevoJefeId);
  const vistos = new Set();
  while (actual && actual.jefe_id && !vistos.has(actual.id)) {
    if (actual.jefe_id === userId) return true;
    vistos.add(actual.id);
    actual = porId.get(actual.jefe_id);
  }
  return false;
}

module.exports = {
  GRUPOS_ZONA, zonasDeLider, cargarUsuarios, jefesDe, ancestros, subordinados,
  idsVisibles, puedeVerDe, enSuEquipo, permisosDe, destinatariosDe, creaCiclo,
};
