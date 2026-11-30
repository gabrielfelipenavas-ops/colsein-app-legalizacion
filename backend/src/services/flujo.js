'use strict';
// Reglas comunes del flujo envío → revisión → aprobación (legalizaciones y
// reportes de kilometraje).
const db = require('../models');

// Estados en los que el documento está "en manos" de revisión/aprobación: el
// colaborador NO puede modificarlo (ni sus gastos/registros) hasta que se lo
// devuelvan para corrección (`rechazado`) o le autoricen una modificación
// (vuelve a `borrador`).
const ESTADOS_BLOQUEADOS = ['enviado', 'revisado', 'aprobado'];
const estaBloqueado = (estado) => ESTADOS_BLOQUEADOS.includes(estado);

// Para cada documento, la última observación dejada por un revisor/aprobador
// (la que el colaborador necesita ver para corregir). Devuelve
// { [id]: { comentarios, estado, rol, por, fecha } }.
async function ultimasObservaciones(tipo, ids) {
  if (!ids.length) return {};
  const filas = await db.Approval.findAll({
    where: { tipo, referencia_id: ids },
    order: [['created_at', 'DESC']],
  });
  // Solo cuenta la ÚLTIMA acción de cada documento: si fue una aprobación sin
  // comentario, ya no se muestra el mensaje de una devolución anterior.
  const ultimas = [];
  const vistos = new Set();
  for (const a of filas) {
    if (vistos.has(a.referencia_id)) continue;
    vistos.add(a.referencia_id);
    ultimas.push(a);
  }
  const conComentario = ultimas.filter((a) => a.comentarios && String(a.comentarios).trim());
  const userIds = [...new Set(conComentario.map((a) => a.aprobador_id))];
  const usuarios = userIds.length
    ? await db.User.findAll({ where: { id: userIds }, attributes: ['id', 'nombre'] })
    : [];
  const nombre = Object.fromEntries(usuarios.map((u) => [u.id, u.nombre]));
  const out = {};
  for (const a of conComentario) {
    if (out[a.referencia_id]) continue; // ya tenemos la más reciente
    out[a.referencia_id] = {
      comentarios: a.comentarios,
      estado: a.estado,
      rol: a.rol_aprobador,
      por: nombre[a.aprobador_id] || null,
      fecha: a.created_at,
    };
  }
  return out;
}

// Agrega `ultima_observacion` a cada documento (instancias Sequelize → JSON)
async function conObservaciones(tipo, docs) {
  const obs = await ultimasObservaciones(tipo, docs.map((d) => d.id));
  return docs.map((d) => ({ ...(d.toJSON ? d.toJSON() : d), ultima_observacion: obs[d.id] || null }));
}

module.exports = { ESTADOS_BLOQUEADOS, estaBloqueado, ultimasObservaciones, conObservaciones };
