'use strict';

// 1) Recorrido GPS real: `track` guarda los puntos que el celular va tomando
//    mientras el recorrido está en curso (GPS, wifi o red celular) y `km_gps`
//    los kilómetros calculados sobre ese trazo al pulsar "Detener".
// 2) Doble visto bueno por factura: `validado` (ya existía) es el "Revisado"
//    de la asistente de gerencia; `aprobado` es el visto bueno del gerente que
//    aprueba. Se guarda quién y cuándo puso cada marca.
module.exports = {
  async up(queryInterface, Sequelize) {
    const trips = await queryInterface.describeTable('trips');
    if (!trips.track) {
      await queryInterface.addColumn('trips', 'track', { type: Sequelize.JSONB, allowNull: true });
    }
    if (!trips.km_gps) {
      await queryInterface.addColumn('trips', 'km_gps', { type: Sequelize.DECIMAL(10, 2), allowNull: true });
    }

    const expenses = await queryInterface.describeTable('expenses');
    const cols = {
      revisado_por: { type: Sequelize.INTEGER, allowNull: true },
      fecha_revision: { type: Sequelize.DATE, allowNull: true },
      aprobado: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
      aprobado_por: { type: Sequelize.INTEGER, allowNull: true },
      fecha_aprobacion: { type: Sequelize.DATE, allowNull: true },
    };
    for (const [name, def] of Object.entries(cols)) {
      if (!expenses[name]) await queryInterface.addColumn('expenses', name, def);
    }

    // Las facturas de legalizaciones YA aprobadas quedan con el visto bueno del gerente
    await queryInterface.sequelize.query(`
      UPDATE expenses e SET aprobado = true, aprobado_por = l.aprobado_por
      FROM expense_legalizations l
      WHERE e.legalization_id = l.id AND l.estado = 'aprobado'
    `);

    // Búsqueda de clientes por NIT
    await queryInterface.addIndex('clients', ['nit'], { name: 'clients_nit_idx' }).catch(() => {});
  },

  async down(queryInterface) {
    await queryInterface.removeColumn('trips', 'track');
    await queryInterface.removeColumn('trips', 'km_gps');
    for (const c of ['revisado_por', 'fecha_revision', 'aprobado', 'aprobado_por', 'fecha_aprobacion']) {
      await queryInterface.removeColumn('expenses', c);
    }
    await queryInterface.removeIndex('clients', 'clients_nit_idx').catch(() => {});
  },
};
