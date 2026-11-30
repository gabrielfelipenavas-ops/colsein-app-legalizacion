const router = require('express').Router();
const bcrypt = require('bcryptjs');
const db = require('../models');
const { auth, requireRole } = require('../middleware/auth');
const { ADMIN_SISTEMA } = require('../roles');
const { sendCredentialsEmail } = require('../services/notifications');
const { idsVisibles, cargarUsuarios, creaCiclo } = require('../services/equipo');

// GET /api/users
router.get('/', auth, requireRole('lider_regional', 'gerente_ventas', 'gerente_aveva', 'control_interno', ...ADMIN_SISTEMA), async (req, res) => {
  try {
    // firma_url es un dato personal (imagen de la firma manuscrita): no se
    // expone en el listado de usuarios; solo el dueño la ve vía /auth/me.
    // Líder regional y gerentes de ventas / AVEVA solo ven a su equipo (organigrama)
    const ids = await idsVisibles(req.user);
    const users = await db.User.findAll({
      where: ids ? { id: ids } : {},
      attributes: { exclude: ['password_hash', 'firma_url'] },
      order: [['nombre', 'ASC']],
    });
    res.json(users);
  } catch (err) {
    res.status(500).json({ error: 'Error' });
  }
});

// POST /api/users
router.post('/', auth, requireRole(...ADMIN_SISTEMA), async (req, res) => {
  try {
    const { nombre, cedula, password, rol, zona, vehiculo_tipo, placa, telefono, lider_regional_id } = req.body;
    const jefe_id = parseInt(req.body.jefe_id, 10) || null;
    if (jefe_id && !(await db.User.findByPk(jefe_id))) return res.status(400).json({ error: 'El jefe seleccionado no existe' });
    // El correo siempre se guarda en minúsculas y sin espacios (así inicia sesión)
    const email = String(req.body.email || '').trim().toLowerCase();
    if (!nombre || !cedula || !email) return res.status(400).json({ error: 'Nombre, cédula y correo son obligatorios' });
    if (!password || String(password).length < 8) return res.status(400).json({ error: 'La contraseña debe tener al menos 8 caracteres' });
    const password_hash = await bcrypt.hash(password, 12);
    const user = await db.User.create({ nombre, cedula, email, password_hash, rol, zona, vehiculo_tipo, placa, telefono, lider_regional_id, jefe_id });
    const { password_hash: _, ...userData } = user.toJSON();
    const email_credenciales_enviado = await sendCredentialsEmail({ nombre, email, password, esNuevo: true });
    res.status(201).json({ ...userData, email_credenciales_enviado });
  } catch (err) {
    console.error(err);
    if (err.name === 'SequelizeUniqueConstraintError') {
      return res.status(400).json({ error: 'Email o cédula ya registrados' });
    }
    res.status(500).json({ error: 'Error al crear usuario' });
  }
});

// PUT /api/users/:id
router.put('/:id', auth, requireRole(...ADMIN_SISTEMA), async (req, res) => {
  try {
    const user = await db.User.findByPk(req.params.id);
    if (!user) return res.status(404).json({ error: 'No encontrado' });
    // Solo campos permitidos (no se aceptan columnas arbitrarias del cuerpo)
    const CAMPOS = ['nombre', 'cedula', 'email', 'rol', 'zona', 'vehiculo_tipo', 'placa', 'telefono', 'lider_regional_id', 'jefe_id', 'activo', 'password'];
    const updateData = {};
    for (const c of CAMPOS) if (req.body[c] !== undefined) updateData[c] = req.body[c];

    // Organigrama: cambiar el jefe directo
    if (updateData.jefe_id !== undefined) {
      const jefeId = parseInt(updateData.jefe_id, 10) || null;
      if (jefeId) {
        const todos = await cargarUsuarios();
        if (!todos.some((u) => u.id === jefeId)) return res.status(400).json({ error: 'El jefe seleccionado no existe' });
        if (creaCiclo(user.id, jefeId, todos)) {
          return res.status(400).json({ error: 'No se puede: esa persona está debajo de este usuario en el organigrama (o es él mismo). Muévela primero.' });
        }
      }
      updateData.jefe_id = jefeId;
      // El dato antiguo "líder regional" deja de usarse: manda el organigrama
      updateData.lider_regional_id = null;
    }
    // Nadie se desactiva a sí mismo (se quedaría sin poder entrar a corregirlo)
    if (updateData.activo === false && user.id === req.user.id) {
      return res.status(400).json({ error: 'No puedes desactivar tu propio usuario' });
    }
    if (updateData.email !== undefined) updateData.email = String(updateData.email || '').trim().toLowerCase();
    const nuevaPassword = updateData.password;
    if (nuevaPassword) {
      if (String(nuevaPassword).length < 8) return res.status(400).json({ error: 'La contraseña debe tener al menos 8 caracteres' });
      updateData.password_hash = await bcrypt.hash(nuevaPassword, 12);
      delete updateData.password;
    }
    await user.update(updateData);
    const { password_hash, ...userData } = user.toJSON();
    // Si el administrador restableció la contraseña, avisar al usuario por correo
    let email_credenciales_enviado;
    if (nuevaPassword) {
      email_credenciales_enviado = await sendCredentialsEmail({ nombre: user.nombre, email: user.email, password: nuevaPassword, esNuevo: false });
    }
    res.json(email_credenciales_enviado === undefined ? userData : { ...userData, email_credenciales_enviado });
  } catch (err) {
    console.error('Update user error:', err);
    if (err.name === 'SequelizeUniqueConstraintError') {
      return res.status(400).json({ error: 'Email o cédula ya registrados en otro usuario' });
    }
    res.status(500).json({ error: 'Error al actualizar el usuario' });
  }
});

// DELETE /api/users/:id — borrar un usuario.
//  - Sus subordinados directos pasan a depender del jefe que él tenía.
//  - Si el usuario NO tiene historial (gastos, legalizaciones, kilometraje,
//    anticipos, aprobaciones...), se elimina definitivamente.
//  - Si TIENE historial, no se borra (se perderían documentos contables):
//    queda DESACTIVADO, sin acceso a la app y fuera del organigrama.
router.delete('/:id', auth, requireRole(...ADMIN_SISTEMA), async (req, res) => {
  try {
    const user = await db.User.findByPk(req.params.id);
    if (!user) return res.status(404).json({ error: 'No encontrado' });
    if (user.id === req.user.id) return res.status(400).json({ error: 'No puedes borrar tu propio usuario' });
    if (user.rol === 'presidente' && req.user.rol !== 'presidente') {
      return res.status(403).json({ error: 'Solo el presidente puede borrar a un presidente' });
    }

    const id = user.id;
    const cuentas = await Promise.all([
      db.Expense.count({ where: { user_id: id } }),
      db.ExpenseLegalization.count({ where: { user_id: id } }),
      db.KilometrageReport.count({ where: { user_id: id } }),
      db.TravelRequest.count({ where: { user_id: id } }),
      db.Trip.count({ where: { user_id: id } }),
      db.AuthRequest.count({ where: { [db.Sequelize.Op.or]: [{ user_id: id }, { autorizado_por: id }] } }),
      db.Approval.count({ where: { aprobador_id: id } }),
      db.ExpenseLegalization.count({ where: { [db.Sequelize.Op.or]: [{ revisado_por: id }, { aprobado_por: id }] } }),
      db.KilometrageReport.count({ where: { [db.Sequelize.Op.or]: [{ revisado_por: id }, { aprobado_por: id }] } }),
      db.TravelRequest.count({ where: { aprobado_por: id } }),
      db.Expense.count({ where: { [db.Sequelize.Op.or]: [{ revisado_por: id }, { aprobado_por: id }] } }),
    ]);
    const tieneHistorial = cuentas.some((n) => n > 0);

    // Los que dependían de él suben al jefe que él tenía
    const reasignados = await db.User.update(
      { jefe_id: user.jefe_id || null, lider_regional_id: null },
      { where: { [db.Sequelize.Op.or]: [{ jefe_id: id }, { lider_regional_id: id }] } }
    );

    if (tieneHistorial) {
      await user.update({ activo: false, jefe_id: null, lider_regional_id: null });
      return res.json({
        resultado: 'desactivado',
        reasignados: reasignados[0],
        mensaje: `${user.nombre} tiene documentos registrados (gastos, legalizaciones, kilometraje o aprobaciones), así que no se eliminó para conservarlos: quedó DESACTIVADO, sin acceso a la app y fuera del organigrama.`,
      });
    }

    await db.Notification.destroy({ where: { user_id: id } });
    await db.EmailMatch.destroy({ where: { user_id: id } });
    await user.destroy();
    res.json({ resultado: 'eliminado', reasignados: reasignados[0], mensaje: `${user.nombre} fue eliminado definitivamente.` });
  } catch (err) {
    console.error('Delete user error:', err);
    res.status(500).json({ error: 'No se pudo borrar el usuario' });
  }
});

module.exports = router;
