/**
 * Credenciales OAuth locales: configuración, lectura/guardado y renovación del token.
 * Nunca se escriben tokens ni secretos en los logs.
 */
import { randomUUID } from 'node:crypto';
import { chmod, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { UserError } from './errors.js';

export const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const TIMEOUT_MS = 30_000;
const EXPIRY_MARGIN_MS = 60_000;
const SCOPES = {
  'drive.file': 'https://www.googleapis.com/auth/drive.file',
  'drive.readonly': 'https://www.googleapis.com/auth/drive.readonly',
};

export const LOGIN_HINT =
  'Abre una terminal en la carpeta "mcp" de STI-Cam, ejecuta "pnpm run login" y vuelve a preguntar.';

export function getConfig(env = process.env, platform = process.platform) {
  const base = platform === 'win32'
    ? env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming')
    : path.join(os.homedir(), '.config');
  const dir = env.STI_CAM_CONFIG_DIR || path.join(base, 'sti-cam-mcp');
  return {
    dir,
    tokenFile: path.join(dir, 'token.json'),
    clientFile: env.STI_CAM_CLIENT_FILE || path.join(dir, 'client.json'),
    scopeName: env.STI_CAM_SCOPE || 'drive.file',
  };
}

export function resolveScope(scopeName) {
  if (!Object.hasOwn(SCOPES, scopeName)) {
    throw new UserError('STI_CAM_SCOPE no es válido. Usa "drive.file" (recomendado) o "drive.readonly".');
  }
  return SCOPES[scopeName];
}

/** @returns {Promise<object|null>} null si el archivo no existe */
async function readJson(file) {
  let raw;
  try {
    raw = await readFile(file, 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw new UserError(`No se pudo leer ${file} (${e.code}).`);
  }
  try {
    return JSON.parse(raw.replace(/^\uFEFF/, ''));
  } catch {
    // Sin adjuntar la causa: el mensaje de JSON.parse puede citar el contenido.
    throw new UserError(`El archivo ${file} no contiene un JSON válido.`);
  }
}

export async function loadClient(config) {
  const data = await readJson(config.clientFile);
  if (!data) {
    throw new UserError(
      `Falta el archivo de credenciales de Google: ${config.clientFile}. Descárgalo desde Google Cloud (cliente OAuth de tipo "App de escritorio") y guárdalo ahí.`,
    );
  }
  if (!data.installed?.client_id) {
    throw new UserError(
      `El archivo ${config.clientFile} no es de un cliente OAuth de tipo "App de escritorio". Crea uno de ese tipo en Google Cloud y descarga su JSON.`,
    );
  }
  return { clientId: data.installed.client_id, clientSecret: data.installed.client_secret };
}

export async function saveToken(config, token) {
  await mkdir(config.dir, { recursive: true, mode: 0o700 });
  const tmp = `${config.tokenFile}.${randomUUID()}.tmp`;
  try {
    await writeFile(tmp, JSON.stringify(token, null, 2), { mode: 0o600, flag: 'wx' });
    await rename(tmp, config.tokenFile);
    await chmod(config.tokenFile, 0o600);
  } catch (e) {
    await rm(tmp, { force: true });
    throw new UserError(`No se pudo guardar la sesión en ${config.tokenFile} (${e.code}).`);
  }
}

/** POST al endpoint de tokens de Google. */
export async function requestToken(fetchFn, client, params) {
  const body = new URLSearchParams({ client_id: client.clientId, ...params });
  if (client.clientSecret) body.set('client_secret', client.clientSecret);
  let res;
  let data;
  try {
    res = await fetchFn(TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    data = await res.json();
  } catch (e) {
    throw new UserError('No se pudo contactar a Google para validar la sesión. Revisa la conexión a internet.', { cause: e });
  }
  if (res.ok && data.access_token) return data;
  if (data.error === 'invalid_grant' || data.error === 'unauthorized_client') {
    throw new UserError(`La sesión de Google venció o fue revocada. ${LOGIN_HINT}`);
  }
  if (data.error === 'invalid_client' || data.error === 'deleted_client') {
    throw new UserError('Google no reconoce el cliente OAuth. Descarga de nuevo client.json desde Google Cloud y ejecuta "pnpm run login".');
  }
  throw new UserError(`Google rechazó la solicitud de acceso (HTTP ${res.status}). Inténtalo de nuevo.`);
}

/**
 * Devuelve getToken({ rejected }): un access token vigente. `rejected` es el
 * token que Drive acaba de rechazar con 401, para forzar la renovación.
 *
 * token.json se relee en cada llamada, así un nuevo login aplica sin reiniciar.
 * El token renovado queda solo en memoria: Claude Desktop puede ejecutarse en
 * Windows con %APPDATA% virtualizado, y escribir ahí crearía una copia que
 * taparía los logins posteriores. Solo se guarda si Google rota el refresh token.
 */
export function createTokenGetter({ config = getConfig(), fetchFn = fetch } = {}) {
  let cached = null; // { source, accessToken, expiresAt }
  let refreshing = null; // { source, promise }

  async function refresh(stored) {
    const client = await loadClient(config);
    const data = await requestToken(fetchFn, client, {
      grant_type: 'refresh_token',
      refresh_token: stored.refresh_token,
    });
    const next = {
      ...stored,
      access_token: data.access_token,
      refresh_token: data.refresh_token || stored.refresh_token,
      expires_at: Date.now() + (data.expires_in || 3600) * 1000,
    };
    if (next.refresh_token !== stored.refresh_token) await saveToken(config, next);
    cached = { source: next.refresh_token, accessToken: next.access_token, expiresAt: next.expires_at };
    return cached.accessToken;
  }

  return async function getToken({ rejected } = {}) {
    const scope = resolveScope(config.scopeName);
    const stored = await readJson(config.tokenFile);
    if (!stored?.refresh_token) {
      throw new UserError(`STI-Cam todavía no está conectado a Google en este computador. ${LOGIN_HINT}`);
    }
    if (config.scopeName === 'drive.readonly' && !String(stored.scope).split(' ').includes(scope)) {
      throw new UserError(`STI_CAM_SCOPE cambió a drive.readonly, pero la sesión guardada no tiene ese permiso. ${LOGIN_HINT}`);
    }

    const source = stored.refresh_token;
    const candidates = [
      cached?.source === source ? cached : null,
      { accessToken: stored.access_token, expiresAt: stored.expires_at },
    ];
    const valid = candidates.find(
      (c) => c?.accessToken && c.accessToken !== rejected && c.expiresAt - EXPIRY_MARGIN_MS > Date.now(),
    );
    if (valid) return valid.accessToken;

    if (refreshing?.source !== source) {
      const entry = { source };
      entry.promise = refresh(stored).finally(() => {
        if (refreshing === entry) refreshing = null;
      });
      refreshing = entry;
    }
    return refreshing.promise;
  };
}
