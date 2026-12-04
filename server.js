
require('dotenv').config();
const express = require('express');
const mysql = require('mysql2/promise');
const cors = require('cors');

// KLYXTY ENTITY TEMPLATE START
// tableName is optional: discovery ignores underscores and case.
// propertyMap overrides inferred JSON names: { database_column: 'dtoProperty' }.
const entities = [

    { className: 'Market', path: '/market', plural: 'markets', tableName: '', propertyMap: {} },
    { className: 'User', path: '/user', plural: 'users', tableName: '', propertyMap: {} },
    { className: 'Portfolio', path: '/portfolio', plural: 'portfolios', tableName: '', propertyMap: {} },
    { className: 'Trade', path: '/trade', plural: 'trades', tableName: '', propertyMap: {} }

];
// KLYXTY ENTITY TEMPLATE END

const app = express();
app.use(cors());
app.use(express.json({ limit: '2mb' }));
const pool = mysql.createPool({
    host: process.env.DB_HOST || '127.0.0.1',
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
    connectionLimit: 10,
    supportBigNumbers: true,
    bigNumberStrings: true,
    dateStrings: true
});
const quote = name => '`' + name.replace(/`/g, '``') + '`';
const normalize = name => name.replace(/_/g, '').toLowerCase();
const camel = name => name.replace(/_([a-z0-9])/gi, (_, c) => c.toUpperCase());
const fail = (status, message) => Object.assign(new Error(message), { status });
const route = fn => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);

async function discover(entity, tables) {
    const candidates = tables.filter(t => [entity.className, entity.plural, entity.className + 's'].some(n => normalize(n) === normalize(t)));
    const table = entity.tableName || (candidates.length === 1 ? candidates[0] : null);
    if (!table || !tables.includes(table)) throw new Error(`Set tableName for ${entity.className}. Available tables: ${tables.join(', ')}`);
    const [columns] = await pool.query(`SELECT COLUMN_NAME AS name, COLUMN_KEY AS keyType, EXTRA AS extra, DATA_TYPE AS dataType FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? ORDER BY ORDINAL_POSITION`, [table]);
    const keys = columns.filter(c => c.keyType === 'PRI');
    if (keys.length !== 1) throw new Error(`${table} must have exactly one primary key`);
    const fields = columns.map(c => ({ ...c, property: entity.propertyMap[c.name] || camel(c.name) }));
    if (new Set(fields.map(c => c.property)).size !== fields.length) throw new Error(`Duplicate DTO properties in ${table}`);
    return { ...entity, table, fields, pk: fields.find(c => c.keyType === 'PRI') };
}
function dto(entity, row) {
    return Object.fromEntries(entity.fields.map(c => [c.property, row[c.name]]));
}
function payloadFields(entity, body, editing) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw fail(400, 'Expected a JSON object');
    const allowed = new Set(entity.fields.map(c => c.property));
    for (const key of Object.keys(body)) if (!allowed.has(key)) throw fail(400, `Unknown property: ${key}`);
    return entity.fields.filter(c => Object.hasOwn(body, c.property) && !/GENERATED/i.test(c.extra.replace(/DEFAULT_GENERATED/gi, '')) && !(c === entity.pk && (editing || /auto_increment/i.test(c.extra))));
}
function value(field, body) {
    const v = body[field.property];
    if (v === null) return null;
    if (typeof v === 'object') {
        if (field.dataType === 'json') return JSON.stringify(v);
        throw fail(400, `Expected scalar for ${field.property}`);
    }
    return v;
}
async function getOne(entity, id) {
    const [rows] = await pool.execute(`SELECT * FROM ${quote(entity.table)} WHERE ${quote(entity.pk.name)} = ? LIMIT 1`, [id]);
    if (!rows.length) throw fail(404, `${entity.className} not found`);
    return dto(entity, rows[0]);
}
function register(entity) {
    const { path, className, plural, pk } = entity;
    const table = quote(entity.table);
    const list = route(async (req, res) => {
        const [rows] = await pool.query(`SELECT * FROM ${table} ORDER BY ${quote(pk.name)}`);
        res.json(rows.map(row => dto(entity, row)));
    });
    app.get(path + '/', list);
    app.get(path + '/' + plural, list);
    app.get(path + '/:id', route(async (req, res) => res.json(await getOne(entity, req.params.id))));
    app.post(path + '/add' + className, route(async (req, res) => {
        const fields = payloadFields(entity, req.body, false);
        const [result] = await pool.execute(`INSERT INTO ${table} (${fields.map(c => quote(c.name)).join(', ')}) VALUES (${fields.map(() => '?').join(', ')})`, fields.map(c => value(c, req.body)));
        const id = /auto_increment/i.test(pk.extra) ? result.insertId : req.body[pk.property];
        res.status(201).json(await getOne(entity, id));
    }));
    app.post(path + '/update' + className, route(async (req, res) => {
        const fields = payloadFields(entity, req.body, true);
        const id = req.body[pk.property];
        if (id == null || !['string', 'number'].includes(typeof id)) throw fail(400, `Missing or invalid ${pk.property}`);
        if (!fields.length) throw fail(400, 'No editable fields supplied');
        await pool.execute(`UPDATE ${table} SET ${fields.map(c => quote(c.name) + ' = ?').join(', ')} WHERE ${quote(pk.name)} = ?`, [...fields.map(c => value(c, req.body)), id]);
        res.json(await getOne(entity, id));
    }));
    console.log(`${className}: ${entity.table} (PK: ${pk.property}) → ${path}/`);
}
app.get('/health', route(async (req, res) => { await pool.query('SELECT 1'); res.json({ status: 'ok' }); }));
async function start() {
    if (!process.env.DB_NAME || !process.env.DB_USER) throw new Error('Set DB_NAME and DB_USER in .env');
    const [rows] = await pool.query(`SELECT TABLE_NAME AS name FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = 'BASE TABLE'`);
    const discovered = await Promise.all(entities.map(e => discover(e, rows.map(r => r.name))));
    discovered.forEach(register);
    app.use((req, res) => res.status(404).json({ message: 'Endpoint not found' }));
    app.use((err, req, res, next) => {
        console.error(err.message);
        const status = err.status || (['ER_DUP_ENTRY', 'ER_NO_REFERENCED_ROW_2'].includes(err.code) ? 409 : ['ER_BAD_NULL_ERROR', 'ER_NO_DEFAULT_FOR_FIELD', 'ER_DATA_TOO_LONG', 'ER_TRUNCATED_WRONG_VALUE_FOR_FIELD'].includes(err.code) ? 400 : 500);
        res.status(status).json({ message: status === 500 ? 'Database or server error; see console' : err.message });
    });
    const host = process.env.HOST || '127.0.0.1';
    const port = Number(process.env.PORT || 8090);
    const server = app.listen(port, host, () => console.log(`Klyxty Express: http://${host}:${port}`));
    server.on('error', async err => { console.error(err.message); await pool.end(); process.exitCode = 1; });
    for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => server.close(async () => { await pool.end(); process.exit(0); }));
}
start().catch(async err => { console.error('Startup failed:', err.message); await pool.end(); process.exitCode = 1; });
