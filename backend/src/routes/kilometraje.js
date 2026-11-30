const router = require('express').Router();
const { body, param, query } = require('express-validator');
const db = require('../models');
const { auth, requireRole } = require('../middleware/auth');
const upload = require('../middleware/upload');
const { notify, notifyRoles } = require('../services/notifications');
const { ROLES, GERENTES, VISORES, APROBADORES, REVISORES, puedeAprobar, aprobadoresDe } = require('../roles');
const { syncTaxiExpense, removeTaxiExpense, recalculateKmReport } = require('../services/taxiExpenses');
const { estaBloqueado, conObservaciones } = require('../services/flujo');
const { idsVisibles, puedeVerDe, enSuEquipo } = require('../services/equipo');

const MESES = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
const periodoDe = (r) => `${MESES[r.periodo_mes - 1]} ${r.periodo_anio}`;

// El reporte de kilometraje funciona como una legalización: una vez enviado
// (enviado / revisado / aprobado) queda bloqueado. Para corregirlo, el revisor
// lo devuelve (`rechazado`) o se autoriza una modificación (vuelve a borrador).
const MSG_REPORTE_BLOQUEADO = 'El reporte de kilometraje de ese mes ya fue enviado para aprobación y no se puede modificar. Solicita autorización de modificación (o espera a que te lo devuelvan para corrección).';

// Un taxi incluido en una legalización ya enviada tampoco se puede cambiar
// desde Kilometraje (el gasto espejo está bloqueado en esa legalización).
async function taxiEnLegalizacionBloqueada(entryId) {
  const exp = await db.Expense.findOne({ where: { kilometrage_entry_id: entryId }, include: [{ model: db.ExpenseLegalization, attributes: ['id', 'estado'] }] });
  const leg = exp?.ExpenseLegalization;
  return leg && estaBloqueado(leg.estado) ? leg : null;
}

// GET /api/kilometraje/reports — list user's reports
router.get('/reports', auth, async (req, res) => {
  try {
    const where = { user_id: req.user.id };
    if (req.query.mes) where.periodo_mes = parseInt(req.query.mes);
    if (req.query.anio) where.periodo_anio = parseInt(req.query.anio);

    const reports = await db.KilometrageReport.findAll({
      where,
      include: [{ model: db.KilometrageEntry, as: 'entries', include: [{ model: db.Client, attributes: ['id', 'nombre', 'ciudad', 'nit'] }, { model: db.Expense, as: 'taxiExpense', attributes: ['id', 'legalization_id'] }] }],
      order: [['periodo_anio', 'DESC'], ['periodo_mes', 'DESC']],
    });
    // Incluye el último mensaje del revisor (qué debe corregir el colaborador)
    res.json(await conObservaciones('kilometraje', reports));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al obtener reportes' });
  }
});

// GET /api/kilometraje/reports/:id
router.get('/reports/:id', auth, async (req, res) => {
  try {
    const report = await db.KilometrageReport.findOne({
      where: { id: req.params.id },
      include: [{ model: db.KilometrageEntry, as: 'entries', include: [{ model: db.Client }, { model: db.Expense, as: 'taxiExpense', attributes: ['id', 'legalization_id'] }] }, { model: db.User, attributes: ['id', 'nombre', 'cedula', 'zona', 'vehiculo_tipo', 'placa'] }],
    });
    if (!report) return res.status(404).json({ error: 'Reporte no encontrado' });
    // Solo el dueño o un aprobador pueden ver el reporte (evita ver datos ajenos por ID)
    if (!(await puedeVerDe(req.user, report.user_id))) {
      return res.status(403).json({ error: 'No tienes permiso para ver este reporte' });
    }
    res.json(report);
  } catch (err) {
    res.status(500).json({ error: 'Error al obtener reporte' });
  }
});

// POST /api/kilometraje/entries — add a daily entry
router.post('/entries', auth, [
  body('fecha').isDate(),
  body('cliente_nombre').notEmpty(),
  body('medio').isIn(['CARRO', 'MOTO']),
  body('km_inicial').isNumeric(),
  body('km_final').isNumeric(),
], async (req, res) => {
  try {
    const { fecha, cliente_nombre, client_id, medio, km_inicial, km_final, peajes, parqueaderos, taxis, taxi_tipo, taxi_origen, taxi_destino, otros, origen_lat, origen_lng, destino_lat, destino_lng, distancia_api } = req.body;

    const d = new Date(fecha);
    const mes = d.getMonth() + 1;
    const anio = d.getFullYear();

    // Find or create the monthly report
    let [report] = await db.KilometrageReport.findOrCreate({
      where: { user_id: req.user.id, periodo_mes: mes, periodo_anio: anio },
      defaults: { user_id: req.user.id, periodo_mes: mes, periodo_anio: anio, estado: 'borrador' },
    });

    if (estaBloqueado(report.estado)) {
      return res.status(400).json({ error: MSG_REPORTE_BLOQUEADO });
    }

    // Get tariff
    const tarifaCarro = parseFloat((await db.SystemConfig.findOne({ where: { clave: 'tarifa_carro' } }))?.valor || process.env.TARIFA_CARRO || '600.65');
    const tarifaMoto = parseFloat((await db.SystemConfig.findOne({ where: { clave: 'tarifa_moto' } }))?.valor || process.env.TARIFA_MOTO || '507.03');
    const tarifa = medio === 'CARRO' ? tarifaCarro : tarifaMoto;

    const kmIni = parseFloat(km_inicial);
    const kmFin = parseFloat(km_final);
    if (Number.isNaN(kmIni) || Number.isNaN(kmFin) || kmIni < 0 || kmFin < 0) {
      return res.status(400).json({ error: 'Los kilómetros deben ser números válidos y no negativos' });
    }
    if (kmFin < kmIni) {
      return res.status(400).json({ error: 'El kilometraje final no puede ser menor que el inicial' });
    }
    // Montos de apoyo no pueden ser negativos
    for (const [campo, etiqueta] of [['peajes', 'peajes'], ['parqueaderos', 'parqueaderos'], ['taxis', 'taxis'], ['otros', 'otros']]) {
      if (req.body[campo] !== undefined && parseFloat(req.body[campo]) < 0) {
        return res.status(400).json({ error: `El valor de ${etiqueta} no puede ser negativo` });
      }
    }

    const totalKm = kmFin - kmIni;
    const valorKm = Math.round(totalKm * tarifa * 100) / 100;

    const entry = await db.KilometrageEntry.create({
      report_id: report.id,
      user_id: req.user.id,
      fecha, cliente_nombre, client_id: client_id || null, medio,
      km_inicial: parseFloat(km_inicial),
      km_final: parseFloat(km_final),
      total_km: totalKm,
      valor_km: valorKm,
      peajes: parseFloat(peajes || 0),
      parqueaderos: parseFloat(parqueaderos || 0),
      taxis: parseFloat(taxis || 0),
      taxi_tipo: taxi_tipo || null,
      taxi_origen: taxi_origen || null,
      taxi_destino: taxi_destino || null,
      otros: parseFloat(otros || 0),
      origen_lat, origen_lng, destino_lat, destino_lng, distancia_api,
    });

    // El taxi del registro se refleja como gasto (categoría Taxi) para poder
    // incluirlo en una legalización de gastos.
    await syncTaxiExpense(entry);

    // Recalculate report totals
    await recalculateReport(report.id);

    res.status(201).json(entry);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al crear registro' });
  }
});

// PUT /api/kilometraje/entries/:id
router.put('/entries/:id', auth, async (req, res) => {
  try {
    const entry = await db.KilometrageEntry.findOne({ where: { id: req.params.id, user_id: req.user.id } });
    if (!entry) return res.status(404).json({ error: 'Registro no encontrado' });

    const report = await db.KilometrageReport.findByPk(entry.report_id);
    if (estaBloqueado(report.estado)) return res.status(400).json({ error: MSG_REPORTE_BLOQUEADO });
    const legTaxi = await taxiEnLegalizacionBloqueada(entry.id);
    if (legTaxi) return res.status(400).json({ error: `El taxi de este registro está en la Legalización #${legTaxi.id}, que ya fue enviada. Solicita autorización de modificación de esa legalización para cambiarlo.` });

    const tarifaCarro = parseFloat((await db.SystemConfig.findOne({ where: { clave: 'tarifa_carro' } }))?.valor || '600.65');
    const tarifaMoto = parseFloat((await db.SystemConfig.findOne({ where: { clave: 'tarifa_moto' } }))?.valor || '507.03');

    // Lista blanca de campos editables (evita que el usuario fije valor_km, total_km,
    // user_id, report_id, etc. directamente y se salte el cálculo por tarifa).
    const editables = ['fecha', 'cliente_nombre', 'client_id', 'medio', 'km_inicial', 'km_final',
      'peajes', 'parqueaderos', 'taxis', 'taxi_tipo', 'taxi_origen', 'taxi_destino', 'otros'];
    const updates = {};
    for (const k of editables) {
      if (req.body[k] !== undefined) updates[k] = req.body[k];
    }

    // Validar montos no negativos
    for (const campo of ['peajes', 'parqueaderos', 'taxis', 'otros']) {
      if (updates[campo] !== undefined && parseFloat(updates[campo]) < 0) {
        return res.status(400).json({ error: `El valor de ${campo} no puede ser negativo` });
      }
    }

    // Recalcular total_km y valor_km en el servidor a partir de los km
    const kmIni = updates.km_inicial !== undefined ? parseFloat(updates.km_inicial) : parseFloat(entry.km_inicial);
    const kmFin = updates.km_final !== undefined ? parseFloat(updates.km_final) : parseFloat(entry.km_final);
    if (Number.isNaN(kmIni) || Number.isNaN(kmFin) || kmIni < 0 || kmFin < 0) {
      return res.status(400).json({ error: 'Los kilómetros deben ser números válidos y no negativos' });
    }
    if (kmFin < kmIni) {
      return res.status(400).json({ error: 'El kilometraje final no puede ser menor que el inicial' });
    }
    const medioFinal = updates.medio || entry.medio;
    const tarifa = medioFinal === 'CARRO' ? tarifaCarro : tarifaMoto;
    updates.total_km = kmFin - kmIni;
    updates.valor_km = Math.round(updates.total_km * tarifa * 100) / 100;

    await entry.update(updates);
    await syncTaxiExpense(entry);
    await recalculateReport(entry.report_id);

    res.json(entry);
  } catch (err) {
    res.status(500).json({ error: 'Error al actualizar' });
  }
});

// DELETE /api/kilometraje/entries/:id
router.delete('/entries/:id', auth, async (req, res) => {
  try {
    const entry = await db.KilometrageEntry.findOne({ where: { id: req.params.id, user_id: req.user.id } });
    if (!entry) return res.status(404).json({ error: 'No encontrado' });
    const report = await db.KilometrageReport.findByPk(entry.report_id);
    if (report && estaBloqueado(report.estado)) return res.status(400).json({ error: MSG_REPORTE_BLOQUEADO });
    const legTaxi = await taxiEnLegalizacionBloqueada(entry.id);
    if (legTaxi) return res.status(400).json({ error: `El taxi de este registro está en la Legalización #${legTaxi.id}, que ya fue enviada: no se puede eliminar.` });
    const reportId = entry.report_id;
    await removeTaxiExpense(entry.id);
    await entry.destroy();
    await recalculateReport(reportId);
    res.json({ message: 'Eliminado' });
  } catch (err) {
    res.status(500).json({ error: 'Error al eliminar' });
  }
});

// POST /api/kilometraje/entries/:id/upload/:field — upload support photo
router.post('/entries/:id/upload/:field', auth, upload.single('foto'), async (req, res) => {
  try {
    const entry = await db.KilometrageEntry.findOne({ where: { id: req.params.id, user_id: req.user.id } });
    if (!entry) return res.status(404).json({ error: 'No encontrado' });

    const rep = await db.KilometrageReport.findByPk(entry.report_id);
    if (rep && estaBloqueado(rep.estado)) return res.status(400).json({ error: MSG_REPORTE_BLOQUEADO });

    const field = req.params.field; // peaje_foto, parqueadero_foto, taxi_foto, otros_foto
    const allowed = ['peaje_foto', 'parqueadero_foto', 'taxi_foto', 'otros_foto'];
    if (!allowed.includes(field)) return res.status(400).json({ error: 'Campo no válido' });

    // req.file.url la calcula el middleware de subida (incluye la subcarpeta
    // YYYY-MM; antes se guardaba sin ella y el soporte quedaba "no disponible")
    const filePath = req.file.url;
    await entry.update({ [field]: filePath });
    // La foto del taxi es el soporte del gasto espejo en la legalización
    if (field === 'taxi_foto') await syncTaxiExpense(entry);

    res.json({ url: filePath });
  } catch (err) {
    res.status(500).json({ error: 'Error al subir archivo' });
  }
});

// POST /api/kilometraje/reports/:id/submit — send report for review
router.post('/reports/:id/submit', auth, async (req, res) => {
  try {
    const report = await db.KilometrageReport.findOne({ where: { id: req.params.id, user_id: req.user.id } });
    if (!report) return res.status(404).json({ error: 'No encontrado' });
    if (!['borrador', 'rechazado'].includes(report.estado)) {
      return res.status(400).json({ error: 'Este reporte ya fue enviado. Solicita autorización de modificación para editarlo.' });
    }
    const reenvio = report.estado === 'rechazado';

    // Validate all entries have required photos
    const entries = await db.KilometrageEntry.findAll({ where: { report_id: report.id } });
    if (entries.length === 0) return res.status(400).json({ error: 'El reporte no tiene registros' });
    for (const e of entries) {
      if (parseFloat(e.peajes) > 0 && !e.peaje_foto) return res.status(400).json({ error: `Falta foto de peaje para ${e.cliente_nombre} (${e.fecha})` });
      if (parseFloat(e.parqueaderos) > 0 && !e.parqueadero_foto) return res.status(400).json({ error: `Falta foto de parqueadero para ${e.cliente_nombre} (${e.fecha})` });
      if (parseFloat(e.taxis) > 0 && !e.taxi_foto) return res.status(400).json({ error: `Falta foto de taxi para ${e.cliente_nombre} (${e.fecha})` });
    }

    // El presidente no requiere autorización: su reporte queda aprobado al enviarlo
    if (req.user.rol === ROLES.PRESIDENTE) {
      await report.update({ estado: 'aprobado', fecha_envio: new Date(), aprobado_por: req.user.id, fecha_aprobacion: new Date() });
      return res.json(report);
    }

    // Al reenviar tras una devolución, la revisión empieza de nuevo
    await report.update({ estado: 'enviado', fecha_envio: new Date(), revisado_por: null, fecha_revision: null, aprobado_por: null, fecha_aprobacion: null });

    // Destinatarios según jerarquía: gerentes → presidente; desarrollador AVEVA →
    // gerente AVEVA; admin → gerencia general/presidencia; el flujo normal pasa
    // primero por el líder regional además de las gerencias.
    const sinLider = [ROLES.ADMIN, ROLES.DESARROLLADOR_AVEVA, ...GERENTES].includes(req.user.rol);
    // La asistente de gerencia revisa todos los reportes (como las legalizaciones)
    const destinatarios = sinLider
      ? [...aprobadoresDe(req.user.rol), ROLES.ASISTENTE_GERENCIA]
      : [ROLES.LIDER, ...aprobadoresDe(req.user.rol), ROLES.ASISTENTE_GERENCIA];

    const periodo = periodoDe(report);
    const total = parseFloat(report.valor_total || 0).toLocaleString('es-CO');
    notifyRoles(destinatarios, {
      emisor: req.user, // de los líderes regionales, solo se avisa al de su equipo
      tipo: 'enviado',
      titulo: reenvio ? 'Kilometraje corregido, pendiente de revisión' : 'Nuevo reporte de kilometraje pendiente',
      mensaje: `${req.user.nombre} ${reenvio ? 'corrigió y reenvió' : 'envió'} el Reporte de Kilometraje de ${periodo} por COP $${total}.`,
      ref_tipo: 'kilometraje',
      ref_id: report.id,
    }).catch(() => {});

    res.json(report);
  } catch (err) {
    console.error('Submit km error:', err);
    res.status(500).json({ error: 'Error al enviar' });
  }
});

// POST /api/kilometraje/reports/:id/review — la asistente de gerencia (o un
// gerente / control interno) revisa el reporte: lo marca `revisado` o lo
// devuelve para corrección con un mensaje. NO es la aprobación final.
router.post('/reports/:id/review', auth, requireRole(...REVISORES), async (req, res) => {
  try {
    const report = await db.KilometrageReport.findByPk(req.params.id, { include: [{ model: db.User, attributes: ['id', 'nombre', 'rol'] }] });
    if (!report) return res.status(404).json({ error: 'No encontrado' });
    if (!['enviado', 'revisado'].includes(report.estado)) {
      return res.status(400).json({ error: 'Solo se pueden revisar reportes enviados o en revisión' });
    }
    if (report.user_id === req.user.id) {
      return res.status(403).json({ error: 'No puedes revisar tu propio reporte de kilometraje' });
    }
    const { action, comentarios } = req.body;
    if (!['revisar', 'rechazar'].includes(action)) {
      return res.status(400).json({ error: 'Acción inválida: usa "revisar" o "rechazar"' });
    }
    if (action === 'rechazar' && !comentarios?.trim()) {
      return res.status(400).json({ error: 'Para devolver el reporte debes escribir qué debe corregir el colaborador' });
    }

    const updateData = { estado: action === 'revisar' ? 'revisado' : 'rechazado', revisado_por: req.user.id, fecha_revision: new Date() };
    if (comentarios) updateData.observaciones = comentarios;
    await report.update(updateData);
    await db.Approval.create({
      tipo: 'kilometraje', referencia_id: report.id,
      aprobador_id: req.user.id, rol_aprobador: req.user.rol,
      estado: action === 'revisar' ? 'revisado' : 'rechazado', comentarios,
    });

    const periodo = periodoDe(report);
    notify({
      user_id: report.user_id,
      tipo: action === 'revisar' ? 'info' : 'rechazado',
      titulo: action === 'revisar' ? 'Kilometraje revisado' : 'Kilometraje devuelto para corrección',
      mensaje: action === 'revisar'
        ? `Tu Reporte de Kilometraje de ${periodo} fue revisado por ${req.user.nombre} y pasa a aprobación.`
        : `${req.user.nombre} te pide cambios en el Reporte de Kilometraje de ${periodo}: "${comentarios}". Ya puedes corregirlo y volver a enviarlo.`,
      ref_tipo: 'kilometraje',
      ref_id: report.id,
      comentarios,
    }).catch(() => {});
    if (action === 'revisar') {
      notifyRoles(aprobadoresDe(report.User?.rol), {
        tipo: 'info',
        titulo: 'Kilometraje revisado, listo para aprobar',
        mensaje: `El Reporte de Kilometraje de ${periodo} de ${report.User?.nombre || 'un usuario'} fue revisado por ${req.user.nombre} y espera aprobación final.`,
        ref_tipo: 'kilometraje',
        ref_id: report.id,
      }).catch(() => {});
    }
    res.json(report);
  } catch (err) {
    console.error('Review km error:', err);
    res.status(500).json({ error: 'Error al revisar el reporte' });
  }
});

// POST /api/kilometraje/reports/:id/approve — approve/reject (leader or manager)
router.post('/reports/:id/approve', auth, requireRole(...APROBADORES), async (req, res) => {
  try {
    const report = await db.KilometrageReport.findByPk(req.params.id, {
      include: [{ model: db.User, attributes: ['id', 'rol'] }],
    });
    if (!report) return res.status(404).json({ error: 'No encontrado' });

    // Nadie aprueba sus propias solicitudes
    if (report.user_id === req.user.id) {
      return res.status(403).json({ error: 'No puedes aprobar tu propio reporte de kilometraje' });
    }
    // Jerarquía: lo de los gerentes SOLO lo autoriza el presidente
    if (!puedeAprobar(req.user.rol, report.User?.rol)) {
      return res.status(403).json({ error: 'Este reporte debe ser autorizado por un nivel superior (gerencia / presidencia)' });
    }
    // El líder regional solo aprueba lo de su equipo
    if (!(await enSuEquipo(req.user, report.user_id))) {
      return res.status(403).json({ error: 'Esta solicitud no es de tu equipo: solo puedes ver y aprobar lo de los colaboradores de tus zonas.' });
    }

    if (!['enviado', 'revisado'].includes(report.estado)) {
      return res.status(400).json({ error: 'Solo se pueden aprobar o devolver reportes enviados o en revisión' });
    }

    const { action, comentarios } = req.body; // action: 'aprobar' | 'rechazar' (= devolver para corrección)
    if (!['aprobar', 'rechazar'].includes(action)) {
      return res.status(400).json({ error: 'Acción inválida: usa "aprobar" o "rechazar"' });
    }
    if (action === 'rechazar' && !comentarios?.trim()) {
      return res.status(400).json({ error: 'Para devolver el reporte debes escribir qué debe corregir el colaborador' });
    }

    const nuevoEstado = action === 'aprobar'
      ? (req.user.rol === 'lider_regional' ? 'revisado' : 'aprobado')
      : 'rechazado';

    const updateData = { estado: nuevoEstado };
    if (req.user.rol === 'lider_regional') {
      updateData.revisado_por = req.user.id;
      updateData.fecha_revision = new Date();
    } else {
      updateData.aprobado_por = req.user.id;
      updateData.fecha_aprobacion = new Date();
    }
    if (comentarios) updateData.observaciones = comentarios;

    await report.update(updateData);
    await db.Approval.create({
      tipo: 'kilometraje', referencia_id: report.id,
      aprobador_id: req.user.id, rol_aprobador: req.user.rol,
      estado: action === 'aprobar' ? 'aprobado' : 'rechazado', comentarios,
    });

    const periodo = periodoDe(report);

    if (req.user.rol === 'lider_regional' && action === 'aprobar') {
      // Forward to gerente_ventas / admin for final approval
      notifyRoles(['gerente_ventas', 'gerente_general'], {
        tipo: 'enviado',
        titulo: 'Kilometraje revisado, pendiente de aprobación final',
        mensaje: `${req.user.nombre} revisó el Reporte de Kilometraje de ${periodo}. Pendiente de aprobación final.`,
        ref_tipo: 'kilometraje',
        ref_id: report.id,
      }).catch(() => {});
    } else {
      // Notify the original user
      notify({
        user_id: report.user_id,
        tipo: action === 'aprobar' ? 'aprobado' : 'rechazado',
        titulo: action === 'aprobar' ? 'Kilometraje aprobado' : 'Kilometraje devuelto: requiere cambios',
        mensaje: action === 'aprobar'
          ? `Tu Reporte de Kilometraje de ${periodo} fue aprobado por ${req.user.nombre}.`
          : `${req.user.nombre} te pide cambios en el Reporte de Kilometraje de ${periodo}: "${comentarios}". Ya puedes corregirlo y volver a enviarlo.`,
        ref_tipo: 'kilometraje',
        ref_id: report.id,
        comentarios,
      }).catch(() => {});
    }

    res.json(report);
  } catch (err) {
    console.error('Approve km error:', err);
    res.status(500).json({ error: 'Error al aprobar' });
  }
});

// GET /api/kilometraje/pending — for leaders/managers: reports pending approval
router.get('/pending', auth, requireRole(...VISORES), async (req, res) => {
  try {
    let estado;
    if (req.user.rol === 'lider_regional') estado = 'enviado';
    else if (['gerente_ventas', 'gerente_aveva'].includes(req.user.rol)) estado = ['enviado', 'revisado'];
    else estado = ['enviado', 'revisado', 'aprobado', 'rechazado']; // gerente_general, presidente, control_interno, contabilidad: ven todo

    const wherePend = { estado };
    // El líder regional solo ve lo de su equipo (sus zonas)
    const idsEquipo = await idsVisibles(req.user);
    if (idsEquipo) wherePend.user_id = idsEquipo;

    let reports = await db.KilometrageReport.findAll({
      where: wherePend,
      include: [
        { model: db.User, attributes: ['id', 'nombre', 'zona', 'email', 'cedula', 'vehiculo_tipo', 'placa', 'rol'] },
        { model: db.KilometrageEntry, as: 'entries', include: [{ model: db.Client }] },
      ],
      order: [['created_at', 'DESC']],
    });

    // Los aprobadores de primer nivel (líder / gerente de ventas / gerente AVEVA)
    // solo ven los reportes que la jerarquía les permite aprobar.
    if ([ROLES.LIDER, ROLES.GERENTE_VENTAS, ROLES.GERENTE_AVEVA].includes(req.user.rol)) {
      reports = reports.filter((r) => puedeAprobar(req.user.rol, r.User?.rol));
    }
    res.json(await conObservaciones('kilometraje', reports));
  } catch (err) {
    res.status(500).json({ error: 'Error' });
  }
});

// Helper: recalculate totals (los taxis ya incluidos en una legalización no
// se suman aquí; ver services/taxiExpenses.js)
const recalculateReport = recalculateKmReport;

module.exports = router;
