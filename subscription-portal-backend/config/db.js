const mysql = require('mysql2/promise');
require('dotenv').config();

let password = process.env.DB_PASS;
if (password && password.startsWith("'") && password.endsWith("'")) {
    password = password.slice(1, -1);
}

const config = {
    user: process.env.DB_USER,
    password: password,
    database: process.env.DB_NAME,
    waitForConnections: true,
    connectionLimit: 10,
    queueLimit: 100,
    connectTimeout: 20000,      // increased from 10s to 20s
    timezone: '+00:00',
    enableKeepAlive: true,       // prevents idle TCP connections from being silently dropped
    keepAliveInitialDelay: 10000, // send keep-alive after 10s of inactivity
    // Serverless instances are frozen between requests, so keep-alives stop and idle sockets
    // get cut by the network. Close idle connections early instead of reusing dead ones.
    maxIdle: 2,
    idleTimeout: 60000
};

if (process.env.DB_SOCKET_PATH) {
    config.socketPath = process.env.DB_SOCKET_PATH;
} else {
    config.host = process.env.DB_HOST;
    if (process.env.DB_PORT) {
        config.port = parseInt(process.env.DB_PORT, 10);
    }
}

const pool = mysql.createPool(config);

// Retry read-only queries once when they fail on a connection that was dropped while idle.
// Writes are never retried, since the first attempt may already have been applied.
const TRANSIENT_DB_ERRORS = ['PROTOCOL_CONNECTION_LOST', 'ECONNRESET', 'EPIPE', 'ETIMEDOUT', 'ER_CON_COUNT_ERROR'];
const READ_ONLY_SQL = /^\s*(SELECT|SHOW|DESCRIBE|EXPLAIN)\b/i;
const originalQuery = pool.query.bind(pool);
pool.query = async (sql, values) => {
    try {
        return await originalQuery(sql, values);
    } catch (err) {
        const text = typeof sql === 'string' ? sql : (sql && sql.sql) || '';
        if (TRANSIENT_DB_ERRORS.includes(err.code) && READ_ONLY_SQL.test(text)) {
            console.warn(`⚠️ Transient DB error (${err.code}), retrying read query once`);
            return originalQuery(sql, values);
        }
        throw err;
    }
};

module.exports = pool;
