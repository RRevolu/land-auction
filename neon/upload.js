'use strict';
// Splits dist/index.mjs into rows for the server_code table and prints the
// fingerprint that neon/loader.mjs must carry. Usage: npm run build:neon && node neon/upload.js
const fs = require('fs'), crypto = require('crypto');
const code = fs.readFileSync('dist/index.mjs', 'utf8');
fs.writeFileSync('dist/upload.sql', `DELETE FROM server_code;\nINSERT INTO server_code VALUES (1, $q$${code}$q$);\n`);
console.log('Run dist/upload.sql in the Neon SQL editor, then set H in neon/loader.mjs to', crypto.createHash('sha256').update(code).digest('hex'), 'and deploy it.');
