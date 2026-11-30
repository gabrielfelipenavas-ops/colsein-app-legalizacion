'use strict';

// Los correos de usuario se guardan en minúsculas y sin espacios. Usuarios
// creados con mayúsculas o un espacio al final no podían iniciar sesión.
// Solo se corrigen los que no chocan con otro usuario ya existente.
module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.query(`
      UPDATE users u SET email = lower(trim(u.email))
      WHERE u.email <> lower(trim(u.email))
        AND NOT EXISTS (SELECT 1 FROM users o WHERE o.id <> u.id AND lower(trim(o.email)) = lower(trim(u.email)))
    `);
  },
  async down() { /* no se puede recuperar la escritura original */ },
};
