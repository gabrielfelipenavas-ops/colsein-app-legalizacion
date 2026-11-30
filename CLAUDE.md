# CLAUDE.md — Contexto para Claude Code

## Qué es este proyecto
Sistema de gestión de gastos y kilometraje para COLSEIN S.A.S. (NIT 800002030), empresa colombiana de medición, control y automatización industrial. Digitaliza el proceso de reportes de transporte y viáticos que antes se hacía en Excel/PDF.

## Stack tecnológico
- **Backend**: Node.js 18+, Express 4, Sequelize 6 (ORM), PostgreSQL 16
- **Frontend**: React 18, Vite 5, Tailwind CSS 3, React Router 6, Axios, Lucide Icons
- **Infra**: Docker Compose (postgres + pgadmin)

## Estructura
```
backend/
  src/index.js          — Entry point Express
  src/models/index.js   — Sequelize models + associations
  src/routes/            — API endpoints (auth, kilometraje, anticipos, expenses, reports, clients, users, config)
  src/middleware/        — auth.js (JWT), upload.js (Multer)
  src/services/          — excelGenerator.js (ExcelJS)
  migrations/            — Sequelize migrations
  seeds/                 — Demo data
  config/database.js     — DB config

frontend/
  src/main.jsx           — React entry + Router
  src/context/           — AuthContext (JWT login)
  src/services/api.js    — Axios API client
  src/pages/             — LoginPage, HomePage, KilometrajePage, FacturasPage, ViajesPage, ReportesPage
  src/components/        — AppLayout (nav), AddEntryModal (km entry with photos+taxis)
  src/utils/helpers.js   — Formatters, constants
```

## Comandos de desarrollo
```bash
# Levantar todo
npm run dev                  # backend (3001) + frontend (5173) simultáneos

# Solo backend
cd backend && npm run dev

# Base de datos
docker-compose up -d         # PostgreSQL + pgAdmin
cd backend && npx sequelize-cli db:migrate
cd backend && npx sequelize-cli db:seed:all

# Frontend
cd frontend && npm run dev
cd frontend && npm run build
```

## Reglas de negocio clave
- Tarifas km: CARRO=$600.65/km, MOTO=$507.03/km (configurables en system_config)
- Peajes, parqueaderos y taxis requieren foto de soporte obligatoria
- Taxis requieren autorización previa + tipo + origen + destino
- Kilometraje se entrega en los primeros 5 días calendario del mes siguiente
- No se reconoce km para ir a oficinas de Colsein
- Anticipos se legalizan máximo 3 días después del retorno
- Recibos de parqueadero necesitan: fecha, nombre, NIT, régimen, dirección, resolución facturación, valor

## Flujo de aprobaciones
Vendedor envía → Líder Regional / Asistente de gerencia revisan → Gerente (ventas o AVEVA) aprueba → Control Interno audita
- La APROBACIÓN FINAL (legalizaciones, kilometraje, anticipos, autorizaciones de taxi/modificación, visto bueno por factura) solo la dan `gerente_ventas` (gerente comercial), `gerente_aveva` y `presidente` (`APROBADORES` en roles.js), y SOLO a quienes están bajo su mando en el organigrama. El líder regional y el gerente general NO aprueban (el líder revisa a su equipo: está en `REVISORES`)
- Organigrama (`users.jefe_id`, `services/equipo.js`, pantalla `/organigrama` para administrador, gerente general y presidente): cada usuario tiene un jefe directo; el equipo de alguien son todos los que tiene debajo (transitivo). Líder regional y gerentes de ventas/AVEVA (`CON_EQUIPO`) solo VEN lo de su equipo; el presidente (cima) aprueba a cualquiera. Sin jefe asignado se usa el de defecto (comercial → líder de su zona, con Bogotá+Santander y Antioquia+Eje Cafetero, o gerente de ventas; líder → gerente de ventas; desarrollador AVEVA → gerente AVEVA; demás → presidente). Las listas de pendientes traen `puede_aprobar` / `puede_revisar` por fila y el frontend usa esas marcas (no replica reglas). Avisos: `destinatariosDe(emisor)` + `notifyUsers`
- Usuarios: PUT /api/users/:id valida ciclos al cambiar `jefe_id`; DELETE /api/users/:id elimina si no hay historial y, si lo hay, desactiva (conserva documentos) y sube a sus subordinados al jefe que tenía
- Nadie aprueba sus propias solicitudes
- Lo que envía un gerente (ventas, general o AVEVA) SOLO lo autoriza el presidente
- El presidente no requiere autorización: sus envíos quedan aprobados automáticamente
- Legalizaciones enviadas quedan bloqueadas; para editarlas el usuario solicita autorización de modificación (tipo `modificacion` en authorization_requests) y un gerente/presidente la aprueba → la legalización vuelve a borrador
- Al crear un usuario (o restablecer su contraseña) se le envían las credenciales por correo (requiere SMTP en .env); cada usuario cambia su contraseña desde el ícono de llave en la app (PUT /api/auth/password)
- Rol `asistente_gerencia` (asistente de gerencia): REVISA todas las legalizaciones (valida factura por factura con PUT /api/expenses/:id/validate y marca `revisado` o devuelve con POST /api/legalizations/:id/review) pero NO da la aprobación final; conjunto REVISORES en roles.js
- Taxis / apps de transporte NO son kilometraje: cada registro de Kilometraje con taxi se refleja automáticamente como gasto (tabla `expenses`, categoría `taxi`, enlazado por `kilometrage_entry_id`; ver `services/taxiExpenses.js`) y se puede incluir en una legalización. En el informe de legalización (PDF/Excel) van en el rubro TRANSPORTES y en "DETALLES DE TRANSPORTE" (fecha, concepto, valor, total). Un taxi incluido en una legalización deja de sumar en el reporte de kilometraje (no se paga dos veces); el gasto espejo solo se edita/elimina desde Kilometraje
- PDF de legalización (`services/pdfGenerator.js`): página 1 en el formato oficial "Legalización de Gastos" (cabecera, matriz rubro × fecha con TARJETA CRÉDITO / GASTO PROGRAMADO / GASTO REAL, anticipo y saldos, observaciones, representación, detalle de transporte, firmas) + anexo factura por factura
- Archivos subidos (fotos de facturas, soportes de kilometraje, firmas): multer los deja en UPLOAD_DIR y el middleware `upload.js` los normaliza (HEIC/PNG/WEBP → JPG, máx. 2000 px, orientación EXIF) y guarda una copia permanente en la tabla `archivos` (`services/archivos.js`). El disco de Railway se borra en cada despliegue, así que PDF/Excel/ZIP y la ruta estática `/uploads` restauran desde la BD lo que falte en disco (`archivos.asegurar(url)`). Si el servicio tiene un volumen de Railway (`RAILWAY_VOLUME_MOUNT_PATH`), `index.js` fija `UPLOAD_DIR=<mount>/uploads` automáticamente. Las rutas usan siempre `req.file.url` (`/uploads/YYYY-MM/uuid.jpg`), nunca `req.file.filename` solo
- Firma manuscrita: cada colaborador registra su firma (ícono de lápiz en la app: dibujada en canvas o imagen subida → POST /api/auth/firma, guardada en UPLOAD_DIR/firmas); se estampa en el PDF de la legalización (GET /api/reports/legalizacion/:id/pdf, generado con pdfkit) para no imprimir/firmar/escanear

- Gastos bloqueados: un gasto atado a una legalización `enviado`/`revisado`/`aprobado` no se puede editar ni borrar (400); los gastos sueltos o de una legalización en `borrador`/`rechazado` sí. Al editar un gasto se reinician sus marcas (`validado`, `aprobado`). Reglas comunes en `services/flujo.js`
- Devolver para corrección: "rechazar" en legalizaciones y kilometraje = devolver (`rechazado`) con mensaje obligatorio; el colaborador ve `ultima_observacion` (último comentario de revisor/gerente), corrige y reenvía; el gerente la recibe de nuevo hasta aprobarla
- Doble visto bueno por factura: `validado` = "Revisado" (asistente, PUT /api/expenses/:id/validate) y `aprobado` = "Aprobado" (gerente con `puedeAprobar`, PUT /api/expenses/:id/approve). Al aprobar la legalización todas sus facturas quedan `aprobado`
- Kilometraje con el mismo flujo: reporte enviado = bloqueado (no se agregan/editan/borran registros ni se confirman recorridos); revisión de la asistente (POST /api/kilometraje/reports/:id/review), aprobación/devolución del gerente, y solicitud de modificación (`authorization_requests` tipo `modificacion`, `ref_tipo: 'kilometraje'`)
- Recorrido GPS: mientras está `en_curso` el celular envía su trazo (POST /api/trips/:id/track; GPS y, sin señal, wifi/red celular del navegador) y al Detener se calcula `km_gps` (`distance.kmDeTrazo`). El navegador deja de dar ubicación con la pantalla bloqueada: se usa Wake Lock y se avisa al usuario
- Clientes por nombre o NIT: GET /api/clients?search= busca en ambos (NIT sin puntos ni dígito de verificación); POST /api/clients no duplica por NIT y responde `nuevo: true|false` (`components/ClientePicker.jsx`)
- Soportes en PDF: se incrustan (pdf-lib) dentro del PDF de la legalización (`generateLegalizationPdfBuffer`)

- Inicio de sesión: el correo se compara en minúsculas y sin espacios, y se guarda así al crear/editar usuarios

## API principal
- POST /api/auth/login — { email, password } → { token, user }
- GET/POST /api/kilometraje/entries — CRUD registros diarios
- POST /api/kilometraje/entries/:id/upload/:field — Subir foto soporte
- POST /api/kilometraje/reports/:id/submit — Enviar reporte
- POST /api/expenses/ocr — OCR local con Tesseract.js (imagen preprocesada con sharp)
- GET /api/reports/kilometraje/:id/excel — Descargar Excel formato oficial

## Usuarios de prueba
- esteban.meza@colsein.co / meza2026 (Comercial)
- carlos.ramirez@colsein.co / ramirez2026 (Líder Regional)  
- biviana.baez@colsein.co / admin2026 (Admin)

## Moneda y formato
- Pesos colombianos (COP), formato $XXX.XXX (punto como separador de miles)
- Fechas en DD/MM/YYYY
- Idioma: Español (Colombia)
