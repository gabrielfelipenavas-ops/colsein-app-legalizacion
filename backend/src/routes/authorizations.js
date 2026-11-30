const router = require('express').Router();
const db = require('../models');
const { auth, requireRole } = require('../middleware/auth');
const { notify, notifyUsers } = require('../services/notifications');
const { idsVisibles, enSuEquipo, destinatariosDe } = require('../services/equipo');
const { ROLES, AUTORIZADORES_ESPECIALES, puedeAprobar } = require('../roles');

const TIPOS = ['taxi', 'gasto_especial', 'modificacion'];

// Documentos que se pueden desbloquear con una solicitud de modificación:
// legalizaciones de gastos y reportes de kilometraje.
const MODIFICABLES = {
  legalizacion: { modelo: () => db.ExpenseLegalization, nombre: 'legalización' },
  kilometraje: { modelo: () => db.KilometrageReport, nombre: 'reporte de kilometraje' },
};

// Al autorizar una solicitud de modificación, la legalización (o el reporte de
// kilometraje) vuelve a borrador para que el usuario pueda editarlo y reenviarlo.
async function desbloquearLegalizacion(solicitud) {
  const def = MODIFICABLES[solicitud.ref_tipo];
  if (solicitud.tipo !== 'modificacion' || !def || !solicitud.ref_id) return;
  const doc = await def.modelo().findByPk(solicitud.ref_id);
  if (!doc) return;
  await doc.update({ estado: 'borrador', revisado_por: null, aprobado_por: null });
}

// GET /api/authorizations — mías (o pendientes si soy autorizador)
router.get('/', auth, async (req, res) => {
  try {
    let where = { user_id: req.user.id };
    if (AUTORIZADORES_ESPECIALES.includes(req.user.rol)) {
      // Los autorizadores ven las de su equipo (el presidente, todas)
      const ids = await idsVisibles(req.user);
      where = ids ? { user_id: ids } : {};
    }
    const list = await db.AuthRequest.findAll({
      where,
      include: [{ model: db.User, attributes: ['id', 'nombre', 'zona', 'rol'] }],
      order: [['created_at', 'DESC']],
      limit: 200,
    });
    res.json(list);
  } catch (err) {
    console.error('List authorizations error:', err);
    res.status(500).json({ error: 'Error al obtener autorizaciones' });
  }
});

// GET /api/authorizations/pending — para autorizadores (Gerente Comercial / General / Presidente)
router.get('/pending', auth, requireRole(...AUTORIZADORES_ESPECIALES), async (req, res) => {
  try {
    let list = await db.AuthRequest.findAll({
      where: { estado: 'pendiente' },
      include: [{ model: db.User, attributes: ['id', 'nombre', 'zona', 'rol'] }],
      order: [['created_at', 'ASC']],
    });
    // Cada autorizador solo ve las solicitudes que la jerarquía le permite
    // decidir (gerentes → solo presidente; línea AVEVA → su gerente AVEVA),
    // y nadie ve las suyas propias como pendientes por autorizar.
    // ... y solo de quienes están bajo su mando en el organigrama.
    const ids = await idsVisibles(req.user);
    list = list.filter((s) => s.user_id !== req.user.id && puedeAprobar(req.user.rol, s.User?.rol) && (ids === null || ids.includes(s.user_id)));
    res.json(list.map((s) => ({ ...s.toJSON(), puede_decidir: true })));
  } catch (err) {
    res.status(500).json({ error: 'Error' });
  }
});

// POST /api/authorizations — solicitar autorización (el gasto se puede cargar igual)
router.post('/', auth, async (req, res) => {
  try {
    const { tipo, concepto, monto, detalle, ref_tipo, ref_id } = req.body;
    if (!concepto || !String(concepto).trim()) {
      return res.status(400).json({ error: 'Describe qué necesitas autorizar (concepto)' });
    }

    const tipoFinal = TIPOS.includes(tipo) ? tipo : 'taxi';

    // Solicitud de modificación: validar que la legalización exista, sea del
    // usuario y esté enviada/revisada/aprobada (bloqueada para edición).
    if (tipoFinal === 'modificacion') {
      const def = MODIFICABLES[ref_tipo];
      if (!def || !ref_id) {
        return res.status(400).json({ error: 'La solicitud de modificación debe referenciar una legalización o un reporte de kilometraje' });
      }
      const doc = await def.modelo().findByPk(ref_id);
      if (!doc || doc.user_id !== req.user.id) {
        return res.status(404).json({ error: `No se encontró el ${def.nombre}` });
      }
      if (['borrador', 'rechazado'].includes(doc.estado)) {
        return res.status(400).json({ error: `El ${def.nombre} no está bloqueado: puedes modificarlo directamente` });
      }
      const yaPendiente = await db.AuthRequest.findOne({
        where: { tipo: 'modificacion', ref_tipo, ref_id, estado: 'pendiente' },
      });
      if (yaPendiente) {
        return res.status(400).json({ error: `Ya hay una solicitud de modificación pendiente para este ${def.nombre}` });
      }
    }

    // El presidente no requiere autorización: sus solicitudes quedan autorizadas de inmediato
    const esPresidente = req.user.rol === ROLES.PRESIDENTE;

    const solicitud = await db.AuthRequest.create({
      user_id: req.user.id,
      tipo: tipoFinal,
      concepto: String(concepto).slice(0, 300),
      monto: parseFloat(monto) >= 0 ? parseFloat(monto) : 0,
      detalle: detalle || null,
      ref_tipo: ref_tipo || null,
      ref_id: ref_id || null,
      estado: esPresidente ? 'autorizado' : 'pendiente',
      autorizado_por: esPresidente ? req.user.id : null,
    });

    if (esPresidente) {
      await desbloquearLegalizacion(solicitud);
      return res.status(201).json(solicitud);
    }

    // Se avisa a quien la autoriza según el organigrama (su gerente; si la
    // pide un gerente, el presidente).
    const montoFmt = parseFloat(solicitud.monto || 0).toLocaleString('es-CO');
    destinatariosDe(req.user).then((ids) => notifyUsers(ids, {
      tipo: 'info',
      titulo: tipoFinal === 'modificacion' ? `Solicitud de modificación de ${MODIFICABLES[ref_tipo]?.nombre || 'legalización'}` : 'Nueva solicitud de autorización',
      mensaje: `${req.user.nombre} solicita ${tipoFinal === 'modificacion' ? `permiso para modificar un ${MODIFICABLES[ref_tipo]?.nombre || 'documento'} ya enviado` : 'autorización'}: ${solicitud.concepto}${montoFmt !== '0' ? ` (COP $${montoFmt})` : ''}.`,
      ref_tipo: null,
      ref_id: solicitud.id,
    })).catch(() => {});

    res.status(201).json(solicitud);
  } catch (err) {
    console.error('Create authorization error:', err);
    res.status(500).json({ error: 'No se pudo crear la solicitud de autorización' });
  }
});

// POST /api/authorizations/:id/decide — autorizar / rechazar
router.post('/:id/decide', auth, requireRole(...AUTORIZADORES_ESPECIALES), async (req, res) => {
  try {
    const solicitud = await db.AuthRequest.findByPk(req.params.id, {
      include: [{ model: db.User, attributes: ['id', 'rol'] }],
    });
    if (!solicitud) return res.status(404).json({ error: 'Solicitud no encontrada' });
    if (solicitud.estado !== 'pendiente') {
      return res.status(400).json({ error: 'Esta solicitud ya fue resuelta' });
    }

    // Nadie autoriza sus propias solicitudes
    if (solicitud.user_id === req.user.id) {
      return res.status(403).json({ error: 'No puedes autorizar tus propias solicitudes' });
    }
    // Jerarquía: las de un gerente SOLO las autoriza el presidente; las de un
    // desarrollador AVEVA, su gerente AVEVA (o el presidente).
    if (!puedeAprobar(req.user.rol, solicitud.User?.rol)) {
      return res.status(403).json({ error: 'Esta solicitud debe autorizarla un nivel superior de la jerarquía' });
    }
    // Solo se autoriza a quien está bajo su mando en el organigrama
    if (!(await enSuEquipo(req.user, solicitud.user_id))) {
      return res.status(403).json({ error: 'Este colaborador no está bajo tu mando en el organigrama: solo puedes ver, revisar y aprobar lo de tu equipo.' });
    }

    const { action, comentarios } = req.body;
    if (action === 'rechazar' && !comentarios?.trim()) {
      return res.status(400).json({ error: 'Para rechazar incluye un comentario con el motivo' });
    }
    const nuevoEstado = action === 'autorizar' ? 'autorizado' : 'rechazado';
    await solicitud.update({ estado: nuevoEstado, autorizado_por: req.user.id, comentarios: comentarios || null });

    // Si se autorizó una modificación, desbloquear la legalización (vuelve a borrador)
    if (nuevoEstado === 'autorizado') await desbloquearLegalizacion(solicitud);

    notify({
      user_id: solicitud.user_id,
      tipo: nuevoEstado === 'autorizado' ? 'aprobado' : 'rechazado',
      titulo: nuevoEstado === 'autorizado' ? 'Autorización concedida' : 'Autorización rechazada',
      mensaje: `Tu solicitud "${solicitud.concepto}" fue ${nuevoEstado === 'autorizado' ? 'autorizada' : 'rechazada'} por ${req.user.nombre}.`,
      ref_tipo: null,
      ref_id: solicitud.id,
      comentarios,
    }).catch(() => {});

    res.json(solicitud);
  } catch (err) {
    console.error('Decide authorization error:', err);
    res.status(500).json({ error: 'No se pudo procesar la autorización' });
  }
});

module.exports = router;
