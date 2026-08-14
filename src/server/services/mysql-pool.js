"use strict";

const mysql = require("mysql2/promise");

function createMysqlPool(config) {
  return mysql.createPool({
    host: config.mysqlHost,
    port: config.mysqlPort,
    user: config.mysqlUser,
    password: config.mysqlPassword,
    database: config.mysqlDatabase,
    waitForConnections: true,
    connectionLimit: config.mysqlConnectionLimit,
    queueLimit: 0,
    connectTimeout: config.mysqlConnectTimeoutMs,
    charset: "utf8mb4",
    timezone: "Z",
    enableKeepAlive: true,
    ssl: config.mysqlSsl ? { rejectUnauthorized: true } : undefined,
  });
}

module.exports = {
  createMysqlPool,
};
