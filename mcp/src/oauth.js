/**
 * Flujo OAuth de escritorio: redirección a loopback (127.0.0.1) con PKCE y state.
 */
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import http from 'node:http';
import { loadClient, requestToken, resolveScope, saveToken } from './auth.js';
import { UserError } from './errors.js';

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const LOGIN_TIMEOUT_MS = 5 * 60_000;

/** Comando para abrir una URL sin pasar por un shell (en cmd, "&" partiría la URL). */
export function browserCommand(url, platform = process.platform) {
  if (platform === 'win32') return ['rundll32.exe', ['url.dll,FileProtocolHandler', url]];
  if (platform === 'darwin') return ['open', [url]];
  return ['xdg-open', [url]];
}

export function openBrowser(url) {
  const [command, args] = browserCommand(url);
  try {
    const child = spawn(command, args, { shell: false, detached: true, stdio: 'ignore' });
    child.on('error', () => {}); // La URL también se imprime: el usuario puede copiarla.
    child.unref();
  } catch {
    // Igual que arriba.
  }
}

function sendPage(res, status, text) {
  res.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    Connection: 'close',
  });
  res.end(`<!doctype html><html lang="es"><meta charset="utf-8"><title>STI-Cam</title><body style="font-family:sans-serif;margin:3rem"><h1>STI-Cam</h1><p>${text}</p></body></html>`);
}

export async function login({
  config,
  fetchFn = fetch,
  open = openBrowser,
  log = console.log,
  timeoutMs = LOGIN_TIMEOUT_MS,
}) {
  const scope = resolveScope(config.scopeName);
  const client = await loadClient(config);
  const state = randomBytes(24).toString('base64url');
  const verifier = randomBytes(48).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');

  const server = http.createServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const redirectUri = `http://127.0.0.1:${server.address().port}`;

  async function finish(params) {
    const error = params.get('error');
    if (error) {
      throw new UserError(error === 'access_denied'
        ? 'No se autorizó el acceso en Google. Ejecuta "pnpm run login" de nuevo cuando quieras conectarlo.'
        : 'Google devolvió un error al autorizar. Ejecuta "pnpm run login" de nuevo.');
    }
    const data = await requestToken(fetchFn, client, {
      grant_type: 'authorization_code',
      code: params.get('code'),
      code_verifier: verifier,
      redirect_uri: redirectUri,
    });
    if (!String(data.scope).split(' ').includes(scope)) {
      throw new UserError('Falta el permiso de Google Drive. Ejecuta "pnpm run login" de nuevo y marca la casilla de Drive.');
    }
    if (!data.refresh_token) {
      throw new UserError('Google no entregó una sesión permanente. Ejecuta "pnpm run login" de nuevo.');
    }
    await saveToken(config, {
      access_token: data.access_token,
      refresh_token: data.refresh_token,
      expires_at: Date.now() + (data.expires_in || 3600) * 1000,
      scope: data.scope,
    });
  }

  let timer;
  try {
    await new Promise((resolve, reject) => {
      let handled = false;
      server.on('request', async (req, res) => {
        let params = null;
        try {
          const url = new URL(req.url, redirectUri);
          if (req.method === 'GET' && url.pathname === '/') params = url.searchParams;
        } catch {
          // URL malformada: se responde 404.
        }
        if (!params) return sendPage(res, 404, 'No encontrado.');
        // Una petición ajena (state incorrecto) no debe cancelar el login en curso.
        if (handled || params.get('state') !== state || !(params.get('code') || params.get('error'))) {
          return sendPage(res, 400, 'Solicitud no válida.');
        }
        handled = true;
        try {
          await finish(params);
          sendPage(res, 200, 'Conexión lista. Ya puedes cerrar esta pestaña y volver a Claude.');
          resolve();
        } catch (e) {
          sendPage(res, 400, 'No se pudo completar la conexión. Revisa el mensaje en la terminal.');
          reject(e);
        }
      });
      timer = setTimeout(
        () => reject(new UserError('Se agotó el tiempo de espera. Ejecuta "pnpm run login" de nuevo.')),
        timeoutMs,
      );

      const authUrl = `${AUTH_URL}?${new URLSearchParams({
        client_id: client.clientId,
        redirect_uri: redirectUri,
        response_type: 'code',
        scope,
        state,
        code_challenge: challenge,
        code_challenge_method: 'S256',
        access_type: 'offline',
        prompt: 'consent',
      })}`;
      log('Abriendo el navegador para conectar STI-Cam con Google.');
      log('Usa la MISMA cuenta de Google con la que subes las fotos desde la app.');
      log(`\nSi el navegador no se abre, copia esta dirección:\n\n${authUrl}\n`);
      open(authUrl);
    });
  } finally {
    clearTimeout(timer);
    server.close();
    // Deja salir la página de respuesta antes de cortar conexiones ociosas.
    setTimeout(() => server.closeAllConnections(), 1000).unref();
  }
}
