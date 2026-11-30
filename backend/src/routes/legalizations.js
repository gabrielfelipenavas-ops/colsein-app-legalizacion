const router = require('express').Router();
const db = require('../models');
const { auth, requireRole } = require('../middleware/auth');
const { notify, notifyRoles, notifyUsers } = require('../services/notifications');
const { ROLES, VISORES, CON_EQUIPO, APROBADORES, REVISORES, puedeAprobar } = require('../roles');
const { recalculateKmReportsForExpenses } = require('../services/taxiExpenses');
const { estaBloqueado, conObservaciones } = require('../services/flujo');
const { idsVisibles, puedeVerDe, enSuEquipo, permisosDe, destinatariosDe } = require('../services/equipo');

// GET /api/legalizations — list user's legalizations
router.get('/', auth, async (req, res) => {
  try {
    const where = {};
    if (!VISORES.includes(req.user.rol)) where.user_id = req.user.id;
    else {
      // El líder regional solo ve las suyas y las de su equipo (sus zonas)
      const ids = await idsVisibles(req.user);
      if (ids) where.user_id = ids;
    }
    const legalizations = await db.ExpenseLegalization.findAll({
      where,
      include: [
        { model: db.User, attributes: ['id', 'nombre', 'zona'] },
        { model: db.TravelRequest, attributes: ['id', 'consecutivo', 'ciudad_destino', 'fecha_ida', 'fecha_regreso'] },
        { model: db.Expense, as: 'expenses' },
      ],
      order: [['created_at', 'DESC']],
    });
    // Incluye el último mensaje del revisor/gerente (p. ej. qué debe corregir)
    res.json(await conObservaciones('legalizacion', legalizations));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al obtener legalizaciones' });
  }
});

// GET /api/legalizations/pending — for approvers
router.get('/pending', auth, requireRole(...VISORES), async (req, res) => {
  try {
    const where = {};
    if (CON_EQUIPO.includes(req.user.rol)) where.estado = ['enviado', 'revisado'];
    else where.estado = ['enviado', 'revisado', 'aprobado', 'rechazado']; // dirección/auditoría ven todo
    // Líder regional y gerentes de ventas / AVEVA solo ven lo de su equipo (organigrama)
    const idsEquipo = await idsVisibles(req.user);
    if (idsEquipo) where.user_id = idsEquipo;

    let legalizations = await db.ExpenseLegalization.findAll({
      where,
      include: [
        { model: db.User, attributes: ['id', 'nombre', 'zona', 'email', 'rol'] },
        { model: db.TravelRequest, attributes: ['id', 'consecutivo', 'ciudad_destino', 'fecha_ida', 'fecha_regreso'] },
        { model: db.Expense, as: 'expenses' },
      ],
      order: [['created_at', 'DESC']],
    });

    // Cada fila indica qué puede hacer ESTE usuario con ella (aprobar solo a
    // quien está bajo su mando; revisar según su rol)
    const permisos = await permisosDe(req.user);
    const filas = await conObservaciones('legalizacion', legalizations);
    res.json(filas.map((l) => ({ ...l, ...permisos(l.user_id, l.User?.rol) })));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error' });
  }
});

// GET /api/legalizations/:id — get with expenses
router.get('/:id', auth, async (req, res) => {
  try {
    const leg = await db.ExpenseLegalization.findByPk(req.params.id, {
      include: [
        { model: db.User, attributes: ['id', 'nombre', 'cedula', 'zona'] },
        { model: db.TravelRequest },
        { model: db.Expense, as: 'expenses', order: [['fecha', 'ASC']] },
      ],
    });
    if (!leg) return res.status(404).json({ error: 'No encontrada' });
    // Solo el dueño o un aprobador pueden verla (evita ver legalizaciones ajenas por ID)
    if (!(await puedeVerDe(req.user, leg.user_id))) {
      return res.status(403).json({ error: 'No tienes permiso para ver esta legalización' });
    }
    res.json(leg);
  } catch (err) {
    res.status(500).json({ error: 'Error' });
  }
});

// POST /api/legalizations — create from travel request or standalone
router.post('/', auth, async (req, res) => {
  try {
    const { travel_request_id, ciudades_visitadas, moneda, tipo, motivo } = req.body;
    let valor_anticipo = 0;

    if (travel_request_id) {
      const tr = await db.TravelRequest.findByPk(travel_request_id);
      if (!tr) return res.status(404).json({ error: 'Solicitud de anticipo no encontrada' });
      if (tr.user_id !== req.user.id) return res.status(403).json({ error: 'No autorizado' });
      valor_anticipo = parseFloat(tr.anticipo_total || 0);
    }

    const leg = await db.ExpenseLegalization.create({
      user_id: req.user.id,
      travel_request_id: travel_request_id || null,
      ciudades_visitadas: ciudades_visitadas || '',
      moneda: moneda || 'COP',
      valor_anticipo,
      estado: 'borrador',
    });
    // Store extra fields as JSON in observaciones_imprevistos for now
    if (tipo || motivo) {
      await leg.update({ observaciones_imprevistos: JSON.stringify({ tipo: tipo || 'local', motivo: motivo || '' }) });
    }

    res.status(201).json(leg);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al crear legalización' });
  }
});

// PUT /api/legalizations/:id — update main fields
router.put('/:id', auth, async (req, res) => {
  try {
    const leg = await db.ExpenseLegalization.findByPk(req.params.id);
    if (!leg) return res.status(404).json({ error: 'No encontrada' });
    if (leg.user_id !== req.user.id) return res.status(403).json({ error: 'No autorizado' });
    if (estaBloqueado(leg.estado)) {
      return res.status(400).json({ error: 'No se puede editar una legalización ya enviada. Solicita autorización de modificación para desbloquearla.' });
    }

    const { ciudades_visitadas, moneda, tipo, motivo, valor_anticipo } = req.body;
    const updates = {};
    if (ciudades_visitadas !== undefined) updates.ciudades_visitadas = ciudades_visitadas;
    if (moneda !== undefined) updates.moneda = moneda;
    if (valor_anticipo !== undefined) updates.valor_anticipo = parseFloat(valor_anticipo) || 0;

    if (tipo !== undefined || motivo !== undefined) {
      let current = {};
      try { current = JSON.parse(leg.observaciones_imprevistos || '{}'); } catch {}
      updates.observaciones_imprevistos = JSON.stringify({
        tipo: tipo !== undefined ? tipo : (current.tipo || 'local'),
        motivo: motivo !== undefined ? motivo : (current.motivo || ''),
      });
    }

    await leg.update(updates);

    // Recalculate totals if valor_anticipo changed
    if (valor_anticipo !== undefined) {
      const gasto_real_total = parseFloat(leg.gasto_real_total || 0);
      const anticipo = parseFloat(updates.valor_anticipo);
      const diff = gasto_real_total - anticipo;
      await leg.update({
        pago_favor_empresa: diff < 0 ? Math.abs(diff) : 0,
        pago_favor_empleado: diff > 0 ? diff : 0,
      });
    }

    res.json(leg);
  } catch (err) {
    console.error('Update legalization error:', err);
    res.status(500).json({ error: 'Error al actualizar legalización' });
  }
});

// PUT /api/legalizations/:id/expenses — associate expenses and recalculate
router.put('/:id/expenses', auth, async (req, res) => {
  try {
    const leg = await db.ExpenseLegalization.findByPk(req.params.id);
    if (!leg) return res.status(404).json({ error: 'No encontrada' });
    if (leg.user_id !== req.user.id) return res.status(403).json({ error: 'No autorizado' });
    if (estaBloqueado(leg.estado)) {
      return res.status(400).json({ error: 'No se pueden modificar los gastos de una legalización ya enviada. Solicita autorización de modificación para desbloquearla.' });
    }

    const { expense_ids } = req.body;

    // Gastos que estaban antes (para recalcular los reportes de kilometraje
    // de los taxis que entran o salen de esta legalización)
    const previos = await db.Expense.findAll({ where: { legalization_id: leg.id }, attributes: ['id'] });

    // Remove previous associations
    await db.Expense.update({ legalization_id: null }, { where: { legalization_id: leg.id } });

    // Associate new expenses
    if (expense_ids && expense_ids.length > 0) {
      await db.Expense.update(
        { legalization_id: leg.id },
        { where: { id: expense_ids, user_id: req.user.id } }
      );
    }

    // Recalculate totals
    const expenses = await db.Expense.findAll({ where: { legalization_id: leg.id } });
    // Suma el valor legalizable (excluye propina y excedente de servicio); si un gasto
    // antiguo no lo tiene, usa el valor total como respaldo.
    const gasto_real_total = expenses.reduce((sum, e) =>
      sum + (e.valor_legalizable != null ? parseFloat(e.valor_legalizable) : parseFloat(e.valor || 0)), 0);
    const valor_anticipo = parseFloat(leg.valor_anticipo || 0);
    const diff = gasto_real_total - valor_anticipo;

    await leg.update({
      gasto_real_total,
      pago_favor_empresa: diff < 0 ? Math.abs(diff) : 0,
      pago_favor_empleado: diff > 0 ? diff : 0,
    });

    // Un taxi incluido aquí deja de sumar en el reporte de kilometraje (y
    // vuelve a sumar si se quita): evita pagarlo dos veces.
    await recalculateKmReportsForExpenses([...previos.map(p => p.id), ...(expense_ids || [])]);

    const updated = await db.ExpenseLegalization.findByPk(leg.id, {
      include: [{ model: db.Expense, as: 'expenses' }],
    });
    res.json(updated);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al actualizar gastos' });
  }
});

// POST /api/legalizations/:id/submit — submit for review
router.post('/:id/submit', auth, async (req, res) => {
  try {
    const leg = await db.ExpenseLegalization.findByPk(req.params.id, {
      include: [{ model: db.Expense, as: 'expenses' }, { model: db.User, attributes: ['nombre', 'rol'] }],
    });
    if (!leg) return res.status(404).json({ error: 'No encontrada' });
    if (leg.user_id !== req.user.id) return res.status(403).json({ error: 'No autorizado' });
    if (!['borrador', 'rechazado'].includes(leg.estado)) {
      return res.status(400).json({ error: 'Esta legalización ya fue enviada. Solicita autorización de modificación para editarla.' });
    }
    if (leg.expenses.length === 0) return res.status(400).json({ error: 'Agrega al menos un gasto' });
    const reenvio = leg.estado === 'rechazado';

    // El presidente no requiere autorización: sus legalizaciones quedan aprobadas al enviarlas
    if (req.user.rol === ROLES.PRESIDENTE) {
      await leg.update({ estado: 'aprobado', aprobado_por: req.user.id });
      await db.Expense.update({ aprobado: true, aprobado_por: req.user.id, fecha_aprobacion: new Date() }, { where: { legalization_id: leg.id } });
      if (leg.travel_request_id) {
        await db.TravelRequest.update({ estado: 'legalizado' }, { where: { id: leg.travel_request_id } });
      }
      return res.json(leg);
    }

    // Al reenviar tras una devolución, la revisión empieza de nuevo
    await leg.update({ estado: 'enviado', revisado_por: null, aprobado_por: null });

    // Update travel request status if linked
    if (leg.travel_request_id) {
      await db.TravelRequest.update({ estado: 'legalizado' }, { where: { id: leg.travel_request_id } });
    }

    // Notificar a quien corresponde según la jerarquía (gerentes → presidente, etc.)
    // y a la asistente de gerencia, que revisa TODAS las legalizaciones enviadas.
    const total = parseFloat(leg.gasto_real_total || 0).toLocaleString('es-CO');
    const aviso = {
      tipo: 'enviado',
      titulo: reenvio ? 'Legalización corregida, pendiente de revisión' : 'Nueva legalización pendiente de aprobación',
      mensaje: `${leg.User?.nombre || 'Un usuario'} ${reenvio ? 'corrigió y reenvió' : 'envió'} la Legalización #${leg.id} por COP $${total} con ${leg.expenses.length} gasto(s).`,
      ref_tipo: 'legalizacion',
      ref_id: leg.id,
    };
    // A sus jefes según el organigrama (líder que revisa y gerente que aprueba)
    destinatariosDe({ id: leg.user_id, rol: leg.User?.rol }, { lideres: true })
      .then((ids) => notifyUsers(ids, aviso)).catch(() => {});
    notifyRoles([ROLES.ASISTENTE_GERENCIA], aviso).catch(() => {});

    res.json(leg);
  } catch (err) {
    console.error('Submit legalization error:', err);
    res.status(500).json({ error: 'Error al enviar' });
  }
});

// POST /api/legalizations/:id/review — la asistente de gerencia (o un gerente /
// control interno) revisa la legalización: la marca `revisado` (facturas bien
// hechas) o la devuelve como `rechazado` con comentario. NO es la aprobación
// final: esa sigue siendo de gerencia/presidencia vía /approve.
router.post('/:id/review', auth, requireRole(...REVISORES), async (req, res) => {
  try {
    const leg = await db.ExpenseLegalization.findByPk(req.params.id, {
      include: [{ model: db.Expense, as: 'expenses' }, { model: db.User, attributes: ['nombre', 'rol'] }],
    });
    if (!leg) return res.status(404).json({ error: 'No encontrada' });
    if (!['enviado', 'revisado'].includes(leg.estado)) {
      return res.status(400).json({ error: 'Solo se pueden revisar legalizaciones enviadas o en revisión' });
    }
    // Nadie revisa sus propias solicitudes
    if (leg.user_id === req.user.id) {
      return res.status(403).json({ error: 'No puedes revisar tu propia legalización' });
    }
    // Líder regional y gerentes solo revisan lo de su equipo
    if (!(await enSuEquipo(req.user, leg.user_id))) {
      return res.status(403).json({ error: 'Este colaborador no está bajo tu mando en el organigrama: solo puedes ver, revisar y aprobar lo de tu equipo.' });
    }

    const { action, comentarios } = req.body;
    if (!['revisar', 'rechazar'].includes(action)) {
      return res.status(400).json({ error: 'Acción inválida: usa "revisar" o "rechazar"' });
    }
    if (action === 'rechazar' && !comentarios?.trim()) {
      return res.status(400).json({ error: 'Para devolver una legalización debes incluir un comentario explicando el motivo' });
    }

    // Validación suave: avisa cuántas facturas quedan sin validar, pero no bloquea.
    const sinValidar = (leg.expenses || []).filter((e) => !e.validado).length;

    const nuevoEstado = action === 'revisar' ? 'revisado' : 'rechazado';
    await leg.update({ estado: nuevoEstado, revisado_por: req.user.id });

    await db.Approval.create({
      tipo: 'legalizacion',
      referencia_id: leg.id,
      aprobador_id: req.user.id,
      rol_aprobador: req.user.rol,
      estado: action === 'revisar' ? 'revisado' : 'rechazado',
      comentarios,
    });

    // Notificar al colaborador que envió la legalización
    notify({
      user_id: leg.user_id,
      tipo: action === 'revisar' ? 'info' : 'rechazado',
      titulo: action === 'revisar' ? 'Legalización revisada' : 'Legalización devuelta para corrección',
      mensaje: action === 'revisar'
        ? `Tu Legalización #${leg.id} fue revisada por ${req.user.nombre} y pasa a aprobación.`
        : `Tu Legalización #${leg.id} fue devuelta por ${req.user.nombre} para corrección: "${comentarios}". Ya puedes modificar la legalización y sus gastos y volver a enviarla.`,
      ref_tipo: 'legalizacion',
      ref_id: leg.id,
      comentarios,
    }).catch(() => {});

    // Si quedó revisada, avisar a los aprobadores de que ya pueden dar la aprobación final
    if (action === 'revisar') {
      const total = parseFloat(leg.gasto_real_total || 0).toLocaleString('es-CO');
      destinatariosDe({ id: leg.user_id, rol: leg.User?.rol }).then((ids) => notifyUsers(ids.filter((id) => id !== req.user.id), {
        tipo: 'info',
        titulo: 'Legalización revisada, lista para aprobar',
        mensaje: `La Legalización #${leg.id} de ${leg.User?.nombre || 'un usuario'} (COP $${total}) fue revisada por ${req.user.nombre} y espera aprobación final.`,
        ref_tipo: 'legalizacion',
        ref_id: leg.id,
      })).catch(() => {});
    }

    res.json({ ...leg.toJSON(), facturas_sin_validar: sinValidar });
  } catch (err) {
    console.error('Review legalization error:', err);
    res.status(500).json({ error: 'Error al revisar la legalización' });
  }
});

// POST /api/legalizations/:id/approve — approve/reject
router.post('/:id/approve', auth, requireRole(...APROBADORES), async (req, res) => {
  try {
    const leg = await db.ExpenseLegalization.findByPk(req.params.id, {
      include: [{ model: db.User, attributes: ['rol'] }],
    });
    if (!leg) return res.status(404).json({ error: 'No encontrada' });
    if (!['enviado', 'revisado'].includes(leg.estado)) {
      return res.status(400).json({ error: 'Solo se pueden aprobar o rechazar legalizaciones enviadas o en revisión' });
    }
    // Nadie aprueba sus propias solicitudes
    if (leg.user_id === req.user.id) {
      return res.status(403).json({ error: 'No puedes aprobar tu propia legalización' });
    }
    // Jerarquía: las legalizaciones de admin las aprueba el gerente general o el
    // presidente; las de los gerentes, SOLO el presidente.
    if (!puedeAprobar(req.user.rol, leg.User?.rol)) {
      return res.status(403).json({ error: 'Esta legalización debe ser autorizada por un nivel superior (gerencia / presidencia)' });
    }
    // Solo se aprueba a quien está bajo su mando en el organigrama
    if (!(await enSuEquipo(req.user, leg.user_id))) {
      return res.status(403).json({ error: 'Este colaborador no está bajo tu mando en el organigrama: solo puedes ver, revisar y aprobar lo de tu equipo.' });
    }

    const { action, comentarios } = req.body;
    if (!['aprobar', 'rechazar'].includes(action)) {
      return res.status(400).json({ error: 'Acción inválida: usa "aprobar" o "rechazar"' });
    }
    if (action === 'rechazar' && !comentarios?.trim()) {
      return res.status(400).json({ error: 'Para devolver la legalización debes escribir qué debe corregir el colaborador' });
    }

    // "rechazar" = devolver para corrección: queda en `rechazado`, el
    // colaborador ve el mensaje, corrige gastos/legalización y la reenvía; el
    // gerente la vuelve a recibir hasta aprobarla.
    const nuevoEstado = action === 'aprobar' ? 'aprobado' : 'rechazado';

    await leg.update({
      estado: nuevoEstado,
      [action === 'aprobar' ? 'aprobado_por' : 'revisado_por']: req.user.id,
    });

    // Al aprobar la legalización, todas sus facturas quedan con el visto bueno
    // "Aprobado" del gerente (las que no lo tuvieran ya).
    if (action === 'aprobar') {
      await db.Expense.update(
        { aprobado: true, aprobado_por: req.user.id, fecha_aprobacion: new Date() },
        { where: { legalization_id: leg.id, aprobado: false } }
      );
    }

    await db.Approval.create({
      tipo: 'legalizacion',
      referencia_id: leg.id,
      aprobador_id: req.user.id,
      rol_aprobador: req.user.rol,
      estado: action === 'aprobar' ? 'aprobado' : 'rechazado',
      comentarios,
    });

    // Notify the user who submitted
    notify({
      user_id: leg.user_id,
      tipo: action === 'aprobar' ? 'aprobado' : 'rechazado',
      titulo: action === 'aprobar' ? 'Legalización aprobada' : 'Legalización devuelta: requiere cambios',
      mensaje: action === 'aprobar'
        ? `Tu Legalización #${leg.id} fue aprobada por ${req.user.nombre}.`
        : `${req.user.nombre} te pide cambios en la Legalización #${leg.id}: "${comentarios}". Ya puedes modificar la legalización y sus gastos y volver a enviarla.`,
      ref_tipo: 'legalizacion',
      ref_id: leg.id,
      comentarios,
    }).catch(() => {});

    res.json(leg);
  } catch (err) {
    console.error('Approve legalization error:', err);
    res.status(500).json({ error: 'Error' });
  }
});

module.exports = router;
