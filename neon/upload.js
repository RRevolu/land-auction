'use strict';
// Writes dist/upload.sql, which stores dist/index.mjs as a new release in the
// server_code table. Usage: npm run build:neon && node neon/upload.js <release>
const fs = require('fs'), crypto = require('crypto');
const release = Number(process.argv[2]);
if (!Number.isInteger(release) || release < 2) throw new Error('Give the next release number, for example: node neon/upload.js 3');
const code = fs.readFileSync('dist/index.mjs', 'utf8');
fs.writeFileSync('dist/upload.sql', `INSERT INTO server_code VALUES (${release * 100}, $q$${code}$q$);\n`);
console.log(`Run dist/upload.sql in the Neon SQL editor. In neon/loader.mjs set R=${release} and H to`, crypto.createHash('sha256').update(code).digest('hex'));
