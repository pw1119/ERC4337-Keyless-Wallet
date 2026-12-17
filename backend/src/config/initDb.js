const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
require('dotenv').config();

async function initializeDatabase() {
  const sqlPath = path.resolve(__dirname, '../../sql/init.sql');
  const sql = fs.readFileSync(sqlPath, 'utf8');
  const connection = await mysql.createConnection({
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    multipleStatements: true,
  });

  try {
    await connection.query(sql);
    const [columns] = await connection.query("SHOW COLUMNS FROM anonaa.transactions LIKE 'userop_json'");
    if (columns.length === 0) {
      await connection.query('ALTER TABLE anonaa.transactions ADD COLUMN userop_json JSON DEFAULT NULL AFTER proof_id');
    }
    console.log('Database initialized successfully');
  } finally {
    await connection.end();
  }
}

if (require.main === module) {
  initializeDatabase().catch((error) => {
    console.error('Database initialization failed:', error.message);
    process.exit(1);
  });
}

module.exports = { initializeDatabase };
