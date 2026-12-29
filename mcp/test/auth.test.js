import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createTokenGetter, getConfig, saveToken } from '../src/auth.js';
import { browserCommand, login } from '../src/oauth.js';

const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const CLIENT = { installed: { client_id: 'cliente-prueba', client_secret: 'secreto-prueba' } };
const json = (body, status = 200) => Response.json(body, { status });

async function setup(t, { token, client = CLIENT, env = {} } = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'sti-cam-mcp-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const config = getConfig({ STI_CAM_CONFIG_DIR: dir, ...env });
  if (client) await writeFile(config.clientFile, `\uFEFF${JSON.stringify(client)}`);
  if (token) await saveToken(config, token);
  return config;
}
const expired = { access_token: 'viejo', refresh_token: 'r1', expires_at: 0, scope: SCOPE };

test('configuración por plataforma y permisos', async (t) => {
  assert.ok(getConfig({ APPDATA: '/roaming' }, 'win32').dir.startsWith('/roaming'));
  assert.ok(getConfig({}, 'linux').dir.includes('.config'));
  const config = await setup(t, { token: expired });
  assert.deepEqual((await readdir(config.dir)).sort(), ['client.json', 'token.json']);
  if (process.platform !== 'win32') assert.equal((await stat(config.tokenFile)).mode & 0o777, 0o600);
});

test('usa el token guardado si está vigente', async (t) => {
  const config = await setup(t, { token: { ...expired, expires_at: Date.now() + 3_600_000 } });
  const getToken = createTokenGetter({ config, fetchFn: () => assert.fail('no debe renovar') });
  assert.equal(await getToken(), 'viejo');
});

test('renueva una sola vez con llamadas simultáneas, y otra vez tras un 401', async (t) => {
  const config = await setup(t, { token: expired });
  let n = 0;
  const getToken = createTokenGetter({
    config,
    fetchFn: async (_url, init) => {
      assert.equal(init.body.get('refresh_token'), 'r1');
      return json({ access_token: `t${++n}`, expires_in: 3600 });
    },
  });
  assert.deepEqual(await Promise.all([getToken(), getToken(), getToken()]), ['t1', 't1', 't1']);
  assert.equal(await getToken(), 't1');
  assert.deepEqual(await Promise.all([getToken({ rejected: 't1' }), getToken({ rejected: 't1' })]), ['t2', 't2']);
  assert.equal(await getToken({ rejected: 't1' }), 't2');
  assert.equal(n, 2);
});

test('un login nuevo aplica sin reiniciar el servidor', async (t) => {
  const config = await setup(t, { token: expired });
  const getToken = createTokenGetter({ config, fetchFn: async () => json({ error: 'invalid_grant' }, 400) });
  await assert.rejects(getToken(), /pnpm run login/);
  await saveToken(config, { ...expired, access_token: 'fresco', refresh_token: 'r2', expires_at: Date.now() + 3_600_000 });
  assert.equal(await getToken(), 'fresco');
});

test('mensajes: sin sesión, sin cliente, cliente web, permiso inválido o faltante', async (t) => {
  const run = async (options) => createTokenGetter({ config: await setup(t, options), fetchFn: () => assert.fail() })();
  await assert.rejects(run({}), /pnpm run login/);
  await assert.rejects(run({ token: expired, client: null }), /Falta el archivo/);
  await assert.rejects(run({ token: expired, client: { web: { client_id: 'x' } } }), /App de escritorio/);
  await assert.rejects(run({ token: expired, env: { STI_CAM_SCOPE: 'drive' } }), /no es válido/);
  await assert.rejects(run({ token: expired, env: { STI_CAM_SCOPE: 'drive.readonly' } }), /no tiene ese permiso/);
});

test('Windows abre la URL sin shell y sin partirla', () => {
  const url = 'https://ejemplo.test/?a=1&b=2';
  assert.deepEqual(browserCommand(url, 'win32'), ['rundll32.exe', ['url.dll,FileProtocolHandler', url]]);
});

/** Ejecuta login() simulando el navegador y el endpoint de tokens. */
async function runLogin(config, { query, tokenResponse }) {
  let auth;
  let pageStatus;
  const logs = [];
  let browser;
  const result = login({
    config,
    timeoutMs: 5000,
    log: (m) => logs.push(m),
    open: (u) => {
      auth = new URL(u);
      browser = (async () => {
        const redirect = auth.searchParams.get('redirect_uri');
        assert.equal((await fetch(`${redirect}/favicon.ico`)).status, 404);
        assert.equal((await fetch(`${redirect}/?code=malo&state=ajeno`)).status, 400);
        const q = new URLSearchParams({ ...query, state: auth.searchParams.get('state') });
        pageStatus = (await fetch(`${redirect}/?${q}`)).status;
      })();
    },
    fetchFn: async (_url, init) => {
      assert.equal(init.body.get('code'), 'codigo');
      assert.equal(init.body.get('redirect_uri'), auth.searchParams.get('redirect_uri'));
      assert.equal(createHash('sha256').update(init.body.get('code_verifier')).digest('base64url'), auth.searchParams.get('code_challenge'));
      return json(tokenResponse);
    },
  });
  const settled = await result.then(() => null, (e) => e);
  await browser;
  return { error: settled, auth, pageStatus, logs };
}

test('login: PKCE, state, loopback y guardado sin exponer secretos', async (t) => {
  const config = await setup(t);
  const r = await runLogin(config, {
    query: { code: 'codigo' },
    tokenResponse: { access_token: 'acceso', refresh_token: 'renovar', expires_in: 3600, scope: SCOPE },
  });
  assert.equal(r.error, null);
  assert.equal(r.pageStatus, 200);
  const p = r.auth.searchParams;
  assert.match(p.get('redirect_uri'), /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.equal(p.get('scope'), SCOPE);
  assert.equal(p.get('code_challenge_method'), 'S256');
  assert.equal(p.get('access_type'), 'offline');
  assert.equal(p.get('prompt'), 'consent');
  assert.equal(JSON.parse(await readFile(config.tokenFile, 'utf8')).refresh_token, 'renovar');
  assert.doesNotMatch(r.logs.join('\n'), /renovar|secreto-prueba/);
});

test('login: rechazo del usuario, permiso sin marcar y tiempo agotado no guardan sesión', async (t) => {
  const config = await setup(t);
  const denied = await runLogin(config, { query: { error: 'access_denied' } });
  assert.match(denied.error.message, /No se autorizó/);
  assert.equal(denied.pageStatus, 400);
  const noScope = await runLogin(config, {
    query: { code: 'codigo' },
    tokenResponse: { access_token: 'a', refresh_token: 'r', scope: 'openid' },
  });
  assert.match(noScope.error.message, /marca la casilla/);
  await assert.rejects(login({ config, open() {}, log() {}, timeoutMs: 20 }), /tiempo de espera/);
  await assert.rejects(stat(config.tokenFile), { code: 'ENOENT' });
});
