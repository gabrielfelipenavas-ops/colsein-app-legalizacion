const db = require('../models');

let nodemailer = null;
try {
  nodemailer = require('nodemailer');
} catch (e) {
  console.warn('[notifications] nodemailer no instalado — sólo notificaciones in-app activas. Ejecuta `npm install` en backend para activar email.');
}

let transporter = null;
function getTransporter() {
  if (!nodemailer) return null;
  if (transporter) return transporter;
  if (!process.env.SMTP_HOST) return null;

  transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: parseInt(process.env.SMTP_PORT || '587'),
    secure: process.env.SMTP_SECURE === 'true',
    auth: process.env.SMTP_USER
      ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
      : undefined,
  });
  return transporter;
}

const APP_URL = process.env.APP_URL || 'http://localhost:5173';
const FROM = process.env.SMTP_FROM || 'COLSEIN Legalizaciones <no-reply@colsein.co>';

const REF_LABEL = {
  kilometraje: 'Reporte de Kilometraje',
  anticipo: 'Solicitud de Anticipo',
  legalizacion: 'Legalización de Gastos',
};

// Escapa caracteres HTML para evitar inyección de código en el correo
function esc(s) {
  if (s === undefined || s === null) return '';
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function htmlTemplate({ titulo, mensaje, ref_tipo, ref_id, comentarios }) {
  const refLabel = REF_LABEL[ref_tipo] || '';
  titulo = esc(titulo);
  mensaje = esc(mensaje);
  comentarios = comentarios ? esc(comentarios) : comentarios;
  const link = ref_tipo
    ? `${APP_URL}/${ref_tipo === 'kilometraje' ? 'km' : ref_tipo === 'anticipo' ? 'viajes' : 'legalizacion'}`
    : APP_URL;
  return `
    <div style="font-family: -apple-system, sans-serif; max-width: 600px; margin: 0 auto; padding: 24px;">
      <div style="background: linear-gradient(135deg, #0ea5e9, #0369a1); color: white; padding: 20px; border-radius: 12px 12px 0 0;">
        <h2 style="margin: 0; font-size: 18px;">COLSEIN S.A.S.</h2>
        <p style="margin: 4px 0 0; opacity: 0.85; font-size: 13px;">Sistema de Legalizaciones</p>
      </div>
      <div style="background: #fff; border: 1px solid #e2e8f0; border-top: none; padding: 24px; border-radius: 0 0 12px 12px;">
        <h3 style="margin: 0 0 12px; color: #0f172a;">${titulo}</h3>
        <p style="margin: 0 0 16px; color: #475569; font-size: 14px; line-height: 1.6;">${mensaje}</p>
        ${refLabel ? `<p style="margin: 0 0 12px; color: #64748b; font-size: 13px;"><strong>Tipo:</strong> ${refLabel}${ref_id ? ` #${ref_id}` : ''}</p>` : ''}
        ${comentarios ? `<div style="background:#fef3c7; border-left: 3px solid #f59e0b; padding: 12px; margin: 16px 0; border-radius: 4px; font-size: 13px; color: #78350f;"><strong>Comentario del aprobador:</strong><br>${comentarios}</div>` : ''}
        <a href="${link}" style="display: inline-block; background: #0ea5e9; color: white; padding: 10px 20px; text-decoration: none; border-radius: 8px; font-weight: 600; margin-top: 8px; font-size: 14px;">Ver en la app</a>
        <p style="margin: 24px 0 0; color: #94a3b8; font-size: 11px; border-top: 1px solid #e2e8f0; padding-top: 12px;">Este es un mensaje automático, por favor no respondas a este correo.</p>
      </div>
    </div>
  `;
}

async function notify({ user_id, tipo = 'info', titulo, mensaje, ref_tipo = null, ref_id = null, comentarios = null }) {
  if (!user_id || !titulo || !mensaje) {
    console.warn('[notifications] notify() requiere user_id, titulo y mensaje');
    return null;
  }

  let notif = null;
  try {
    notif = await db.Notification.create({
      user_id,
      tipo,
      titulo,
      mensaje,
      ref_tipo,
      ref_id,
      leida: false,
      email_enviado: false,
    });
  } catch (err) {
    console.error('[notifications] Error creando notificación in-app:', err.message);
  }

  const t = getTransporter();
  if (!t) return notif;

  try {
    const user = await db.User.findByPk(user_id, { attributes: ['email', 'nombre'] });
    if (!user || !user.email) return notif;

    await t.sendMail({
      from: FROM,
      to: user.email,
      subject: `[COLSEIN] ${titulo}`,
      html: htmlTemplate({ titulo, mensaje, ref_tipo, ref_id, comentarios }),
    });

    if (notif) await notif.update({ email_enviado: true });
  } catch (err) {
    console.error('[notifications] Error enviando email:', err.message);
  }

  return notif;
}

// Correo de bienvenida con las credenciales de acceso para un usuario nuevo
// (o cuya contraseña restableció el administrador). No crea notificación
// in-app (el usuario aún no ha entrado a la app). Devuelve true si se envió.
async function sendCredentialsEmail({ nombre, email, password, esNuevo = true }) {
  const t = getTransporter();
  if (!t) {
    console.warn('[notifications] SMTP no configurado — no se pudo enviar el correo de credenciales a', email);
    return false;
  }
  const titulo = esNuevo ? 'Bienvenido(a) al Sistema de Legalizaciones' : 'Tu contraseña fue restablecida';
  const intro = esNuevo
    ? `Hola ${esc(nombre)}, se creó tu cuenta en el Sistema de Legalizaciones de COLSEIN S.A.S. Estos son tus datos de acceso:`
    : `Hola ${esc(nombre)}, un administrador restableció tu contraseña. Estos son tus nuevos datos de acceso:`;
  const html = `
    <div style="font-family: -apple-system, sans-serif; max-width: 600px; margin: 0 auto; padding: 24px;">
      <div style="background: linear-gradient(135deg, #0ea5e9, #0369a1); color: white; padding: 20px; border-radius: 12px 12px 0 0;">
        <h2 style="margin: 0; font-size: 18px;">COLSEIN S.A.S.</h2>
        <p style="margin: 4px 0 0; opacity: 0.85; font-size: 13px;">Sistema de Legalizaciones</p>
      </div>
      <div style="background: #fff; border: 1px solid #e2e8f0; border-top: none; padding: 24px; border-radius: 0 0 12px 12px;">
        <h3 style="margin: 0 0 12px; color: #0f172a;">${titulo}</h3>
        <p style="margin: 0 0 16px; color: #475569; font-size: 14px; line-height: 1.6;">${intro}</p>
        <div style="background: #f1f5f9; border: 1px solid #e2e8f0; border-radius: 8px; padding: 16px; margin: 0 0 16px; font-size: 14px; color: #0f172a;">
          <p style="margin: 0 0 8px;"><strong>Usuario:</strong> ${esc(email)}</p>
          <p style="margin: 0;"><strong>Contraseña:</strong> ${esc(password)}</p>
        </div>
        <p style="margin: 0 0 16px; color: #475569; font-size: 13px; line-height: 1.6;">
          Por seguridad, te recomendamos cambiar esta contraseña al ingresar: toca el ícono de la
          llave en la parte superior de la app y elige una contraseña nueva.
        </p>
        <a href="${APP_URL}" style="display: inline-block; background: #0ea5e9; color: white; padding: 10px 20px; text-decoration: none; border-radius: 8px; font-weight: 600; margin-top: 8px; font-size: 14px;">Ingresar a la app</a>
        <p style="margin: 24px 0 0; color: #94a3b8; font-size: 11px; border-top: 1px solid #e2e8f0; padding-top: 12px;">Este es un mensaje automático, por favor no respondas a este correo.</p>
      </div>
    </div>
  `;
  try {
    await t.sendMail({
      from: FROM,
      to: email,
      subject: `[COLSEIN] ${titulo}`,
      html,
    });
    return true;
  } catch (err) {
    console.error('[notifications] Error enviando correo de credenciales:', err.message);
    return false;
  }
}

async function notifyRoles(roles, payload) {
  if (!roles || roles.length === 0) return;
  try {
    const recipients = await db.User.findAll({
      where: { rol: roles, activo: true },
      attributes: ['id'],
    });
    await Promise.all(recipients.map(u => notify({ ...payload, user_id: u.id })));
  } catch (err) {
    console.error('[notifications] Error notificando roles:', err.message);
  }
}

// Notifica a una lista concreta de usuarios (p. ej. los jefes del emisor
// según el organigrama: services/equipo.destinatariosDe)
async function notifyUsers(ids, payload) {
  const unicos = [...new Set((ids || []).filter(Boolean))];
  if (!unicos.length) return;
  try {
    await Promise.all(unicos.map(id => notify({ ...payload, user_id: id })));
  } catch (err) {
    console.error('[notifications] Error notificando usuarios:', err.message);
  }
}

module.exports = { notify, notifyRoles, notifyUsers, sendCredentialsEmail };
