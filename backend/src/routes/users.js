const router = require('express').Router();
const bcrypt = require('bcryptjs');
const db = require('../models');
const { auth, requireRole } = require('../middleware/auth');
const { ADMIN_SISTEMA } = require('../roles');
const { sendCredentialsEmail } = require('../services/notifications');
const { idsVisibles } = require('../services/equipo');

// GET /api/users
router.get('/', auth, requireRole('lider_regional', 'gerente_ventas', 'control_interno', ...ADMIN_SISTEMA), async (req, res) => {
  try {
    // firma_url es un dato personal (imagen de la firma manuscrita): no se
    // expone en el listado de usuarios; solo el dueño la ve vía /auth/me.
    // El líder regional solo ve a su equipo (los colaboradores de sus zonas)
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
    // El correo siempre se guarda en minúsculas y sin espacios (así inicia sesión)
    const email = String(req.body.email || '').trim().toLowerCase();
    if (!nombre || !cedula || !email) return res.status(400).json({ error: 'Nombre, cédula y correo son obligatorios' });
    if (!password || String(password).length < 8) return res.status(400).json({ error: 'La contraseña debe tener al menos 8 caracteres' });
    const password_hash = await bcrypt.hash(password, 12);
    const user = await db.User.create({ nombre, cedula, email, password_hash, rol, zona, vehiculo_tipo, placa, telefono, lider_regional_id });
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
    const updateData = { ...req.body };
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
    res.status(500).json({ error: 'Error' });
  }
});

module.exports = router;
