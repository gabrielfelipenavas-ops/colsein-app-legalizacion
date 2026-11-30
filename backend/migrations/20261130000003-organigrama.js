'use strict';

// Organigrama: cada usuario tiene un jefe directo (users.jefe_id). Define
// quién está bajo el mando de quién: qué ve cada líder/gerente y a quién
// puede aprobar. Se ajusta en la pantalla "Organigrama".
//
// Punto de partida (solo donde no hay ambigüedad; el resto se ajusta a mano):
//   - quien ya tenía líder regional asignado → ese líder
//   - comercial → el único líder activo de su zona (Bogotá incluye Santander;
//     Antioquia incluye Eje Cafetero)
//   - líder regional → el único gerente de ventas
//   - desarrollador AVEVA → el único gerente AVEVA
//   - gerentes → el único presidente
const GRUPOS = [['bogota', 'santander'], ['antioquia', 'eje cafetero']];
const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase();
const zonasDe = (zona) => {
  const z = norm(zona);
  if (!z) return [];
  return GRUPOS.find((g) => g.includes(z)) || [z];
};

module.exports = {
  async up(queryInterface, Sequelize) {
    const tabla = await queryInterface.describeTable('users');
    if (!tabla.jefe_id) {
      await queryInterface.addColumn('users', 'jefe_id', { type: Sequelize.INTEGER, allowNull: true });
    }

    const [users] = await queryInterface.sequelize.query(
      'SELECT id, rol, zona, lider_regional_id, jefe_id, activo FROM users'
    );
    const activos = users.filter((u) => u.activo);
    const unico = (rol) => {
      const l = activos.filter((u) => u.rol === rol);
      return l.length === 1 ? l[0].id : null;
    };
    const gerenteVentas = unico('gerente_ventas');
    const gerenteAveva = unico('gerente_aveva');
    const presidente = unico('presidente');

    for (const u of users) {
      if (u.jefe_id || u.rol === 'presidente') continue;
      let jefe = null;
      if (u.lider_regional_id && u.lider_regional_id !== u.id && users.some((x) => x.id === u.lider_regional_id)) {
        jefe = u.lider_regional_id;
      } else if (u.rol === 'comercial') {
        const lideres = activos.filter((x) => x.rol === 'lider_regional' && zonasDe(x.zona).includes(norm(u.zona)));
        jefe = lideres.length === 1 ? lideres[0].id : null;
      } else if (u.rol === 'lider_regional') {
        jefe = gerenteVentas;
      } else if (u.rol === 'desarrollador_aveva') {
        jefe = gerenteAveva;
      } else if (['gerente_ventas', 'gerente_aveva', 'gerente_general'].includes(u.rol)) {
        jefe = presidente;
      }
      if (jefe && jefe !== u.id) {
        await queryInterface.sequelize.query('UPDATE users SET jefe_id = :jefe WHERE id = :id', { replacements: { jefe, id: u.id } });
      }
    }
  },

  async down(queryInterface) {
    await queryInterface.removeColumn('users', 'jefe_id');
  },
};
