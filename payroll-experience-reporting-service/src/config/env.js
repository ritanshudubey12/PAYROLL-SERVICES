'use strict';
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../../.env'), quiet: true });

function required(name, minLength = 1) {
  const value = process.env[name];
  if (!value || value.length < minLength) {
    throw new Error(`Missing or too short environment variable ${name}. Run: npm run setup`);
  }
  return value;
}

module.exports = {
  required,
  load() {
    return {
      nodeEnv: process.env.NODE_ENV || 'development',
      port: Number(required('PORT')),
      databaseUrl: required('DATABASE_URL'),
      serviceToken: required('STATIC_BEARER_TOKEN', 32),
    };
  },
};
