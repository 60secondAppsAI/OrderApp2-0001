# Klyxty Express prototype

Requires Node.js 20+ and an existing MySQL/MariaDB database with the three entity tables. Does not create or migrate tables.

1. Copy `.env.example` to `.env` and edit DB_HOST, DB_PORT, DB_USER, DB_PASSWORD and DB_NAME. Quote passwords containing #. Use a database account with SELECT, INSERT and UPDATE permissions on the three tables.
2. Run `npm install` once, then `npm start`. Stop Spring Boot first if it occupies port 8090.
3. Test `curl http://localhost:8090/health` and `curl http://localhost:8090/dataCenter/`.
4. Open the existing SPA unchanged if it uses localhost:8090.

The entities array at the top of server.js is the Klyxty template insertion point. Table discovery matches singular/plural names ignoring case and underscores. Set tableName explicitly if discovery fails. propertyMap maps database column names to DTO property names where camelCase inference differs. A single primary key per table is required. The list alias is configurable via plural. Lists return arrays, detail and writes return plain DTO objects. No delete endpoint.

This is an unauthenticated local prototype with open CORS; do not expose it publicly or use it with sensitive data. Even localhost can be accessed by browser pages under open CORS. Use a disposable database copy. No Spring-specific business rules, nested relationship DTOs, response wrappers, or custom validation are replicated. SQL constraints still apply. MariaDB JSON columns reported as text require string values or explicit mapping enhancements. Large numeric IDs may be returned as strings. No live database integration testing has been performed.
