#!/usr/bin/env node
import { getConfig } from './auth.js';
import { UserError } from './errors.js';
import { login } from './oauth.js';

try {
  const config = getConfig();
  await login({ config });
  console.log(`Listo. STI-Cam quedó conectado. Sesión guardada en ${config.tokenFile}`);
} catch (e) {
  console.error(e instanceof UserError ? e.message : `Error inesperado: ${e.message}`);
  process.exitCode = 1;
}
