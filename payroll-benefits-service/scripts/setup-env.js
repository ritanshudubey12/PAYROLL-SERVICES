'use strict';
// Creates .env (random local secrets) and a private Postman environment. Both are gitignored.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const root = path.join(__dirname, '..');
const service = require('./service.config');
const secret = () => crypto.randomBytes(32).toString('hex');
const envFile = path.join(root, '.env');

if (!fs.existsSync(envFile)) {
  const dbPassword = crypto.randomBytes(18).toString('hex');
  const lines = fs.readFileSync(path.join(root, '.env.example'), 'utf8').split(/\r?\n/).map((line) => {
    const name = line.split('=')[0];
    if (name === 'DB_PASSWORD') return `DB_PASSWORD=${dbPassword}`;
    if (name === 'PORT') return `PORT=${service.port}`;
    if (name === 'DATABASE_URL') return `DATABASE_URL=postgresql://payroll:${dbPassword}@127.0.0.1:${service.dbPort}/${service.dbName}`;
    if (service.generated.includes(name)) return `${name}=${secret()}`;
    return line;
  });
  fs.writeFileSync(envFile, lines.join('\n'));
  console.log('Created .env');
}

const env = require('dotenv').parse(fs.readFileSync(envFile));
const values = { base_url: `http://127.0.0.1:${env.PORT}`, tenant_id: '1001', organization_id: '2001', user_id: '3001', checker_user_id: '3002', software_id: '4001' };
const secrets = { static_token: env.STATIC_BEARER_TOKEN };
for (const [variable, name] of Object.entries(service.postmanSecrets || {})) secrets[variable] = env[name];
fs.writeFileSync(path.join(root, 'postman/local.postman_environment.json'), JSON.stringify({
  name: `${service.name} (local)`,
  values: [
    ...Object.entries(values).map(([key, value]) => ({ key, value, enabled: true })),
    ...Object.entries(secrets).map(([key, value]) => ({ key, value, type: 'secret', enabled: true })),
  ],
}, null, 2));
console.log('Created postman/local.postman_environment.json');
