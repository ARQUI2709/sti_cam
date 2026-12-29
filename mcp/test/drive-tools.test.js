import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createDrive } from '../src/drive.js';
import { createServer } from '../src/server.js';

const FOLDER = 'application/vnd.google-apps.folder';
const SHEET = 'application/vnd.google-apps.spreadsheet';
const json = (body, status = 200) => Response.json(body, { status });
const folder = (id, name, parent) => ({ id, name, mimeType: FOLDER, parents: [parent], createdTime: '2026-01-01T00:00:00.000Z' });
const photo = (id, name, parent, createdTime, extra = {}) =>
  ({ id, name, mimeType: 'image/jpeg', parents: [parent], createdTime, size: '2048', ...extra });

const baseFiles = () => [
  folder('root-sti', 'STI-Fotos', 'root'),
  folder('p-torre', 'Torre Médica', 'root-sti'),
  folder('p-norte', 'Edificio Norte', 'root-sti'),
  folder('p-sur', 'Edificio Sur', 'root-sti'),
  folder('p-quote', "O'Neil \\ Sede", 'root-sti'),
  folder('otra', 'Personal', 'root'),
  photo('foto-torre-1', 'STI_Torre_A_001.jpg', 'p-torre', '2026-03-10T04:59:59.000Z'), // 9 mar, 23:59:59 Bogotá
  photo('foto-torre-2', 'STI_Torre_B_002.jpg', 'p-torre', '2026-03-10T05:00:00.000Z', { properties: { lat: '4.6', lng: '-74.1', alt: '2600' } }),
  photo('foto-torre-3', 'STI_Torre_C_003.jpg', 'p-torre', '2026-03-11T04:59:59.000Z', { webViewLink: 'https://drive.google.com/file/d/foto-torre-3/view?usp=drivesdk' }),
  photo('foto-norte-1', 'STI_Edificio_D_001.jpg', 'p-norte', '2026-04-01T12:00:00.000Z'),
  photo('foto-privada', 'privada.jpg', 'otra', '2026-05-01T12:00:00.000Z'),
  { id: 'hoja-torre', name: 'STI_000_Torre Médica', mimeType: SHEET, parents: ['p-torre'], createdTime: '2026-03-01T00:00:00.000Z' },
  { id: 'hoja-quote', name: "STI_000_O'Neil \\ Sede", mimeType: SHEET, parents: ['p-quote'], createdTime: '2026-03-01T00:00:00.000Z' },
];

/** Drive simulado: interpreta el subconjunto de "q" que usa el cliente. */
function fakeDrive(files, { serverPage = Infinity } = {}) {
  const calls = [];
  const fetchFn = async (input, init) => {
    const url = new URL(input);
    calls.push({ url, init });
    assert.equal(init.method, 'GET');
    assert.ok(init.signal);
    const byId = url.pathname.match(/\/files\/(.+)$/);
    if (byId) {
      const file = files.find((f) => f.id === decodeURIComponent(byId[1]));
      return file ? json(file) : json({}, 404);
    }
    const q = url.searchParams.get('q');
    const unquote = (s) => s.replace(/\\(.)/g, '$1');
    const parents = [...q.matchAll(/'([^']+)' in parents/g)].map((m) => m[1]);
    const name = q.match(/name=('(?:\\.|[^'\\])*')/)?.[1];
    const mime = q.match(/mimeType='([^']+)'/)?.[1];
    const from = q.match(/createdTime >= '([^']+)'/)?.[1];
    const before = q.match(/createdTime < '([^']+)'/)?.[1];
    assert.match(q, /trashed=false/);
    let hits = files.filter((f) => !f.trashed
      && f.parents.some((p) => parents.includes(p))
      && (!name || f.name === unquote(name.slice(1, -1)))
      && (mime ? f.mimeType === mime : f.mimeType.startsWith('image/'))
      && (!from || f.createdTime >= from)
      && (!before || f.createdTime < before));
    if (url.searchParams.get('orderBy') === 'createdTime desc') {
      hits = hits.sort((a, b) => b.createdTime.localeCompare(a.createdTime));
    }
    const start = Number(url.searchParams.get('pageToken') || 0);
    const end = start + Math.min(serverPage, Number(url.searchParams.get('pageSize')));
    return json({ files: hits.slice(start, end), ...(end < hits.length && { nextPageToken: String(end) }) });
  };
  return { calls, fetchFn };
}

async function connect(t, fetchFn, getToken = async () => 'tok') {
  const server = createServer(createDrive({ getToken, fetchFn }));
  const client = new Client({ name: 'test', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  t.after(() => client.close());
  await client.listTools(); // Activa la validación de outputSchema en el cliente.
  const call = (name, args = {}) => client.callTool({ name, arguments: args });
  return {
    client,
    ok: async (name, args) => {
      const r = await call(name, args);
      assert.ok(!r.isError, r.content[0].text);
      assert.deepEqual(JSON.parse(r.content[0].text), r.structuredContent);
      return r.structuredContent;
    },
    fail: async (name, args) => {
      const r = await call(name, args);
      assert.equal(r.isError, true);
      return r.content[0].text;
    },
  };
}

test('todas las herramientas son de solo lectura', async (t) => {
  const { client } = await connect(t, fakeDrive([]).fetchFn);
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((x) => x.name).sort(),
    ['hoja_proyecto', 'listar_fotos', 'listar_proyectos', 'obtener_enlace', 'ultima_foto']);
  for (const x of tools) {
    assert.equal(x.annotations.readOnlyHint, true);
    assert.ok(x.outputSchema);
  }
});

test('listar_proyectos: solo carpetas de STI-Fotos; aviso si está vacío', async (t) => {
  const api = await connect(t, fakeDrive(baseFiles(), { serverPage: 2 }).fetchFn);
  const { proyectos } = await api.ok('listar_proyectos');
  assert.equal(proyectos.length, 4);
  assert.ok(!proyectos.some((p) => p.nombre === 'Personal'));
  assert.equal(proyectos[0].enlace, 'https://drive.google.com/drive/folders/p-torre');

  const empty = await connect(t, fakeDrive([]).fetchFn);
  assert.match((await empty.ok('listar_proyectos')).aviso, /misma cuenta/);
});

test('listar_fotos: orden, enlaces, ubicación, límite y hayMas', async (t) => {
  const api = await connect(t, fakeDrive(baseFiles(), { serverPage: 1 }).fetchFn);
  const r = await api.ok('listar_fotos', { proyecto: 'torre medica', limite: 2 });
  assert.deepEqual(r.fotos.map((f) => f.id), ['foto-torre-3', 'foto-torre-2']);
  assert.equal(r.total, 2);
  assert.equal(r.hayMas, true);
  assert.equal(r.fotos[0].enlace, 'https://drive.google.com/file/d/foto-torre-3/view?usp=drivesdk');
  assert.equal(r.fotos[1].enlace, 'https://drive.google.com/file/d/foto-torre-2/view');
  assert.equal(r.fotos[1].enlaceImagen, 'https://drive.google.com/thumbnail?id=foto-torre-2&sz=w1600');
  assert.deepEqual(r.fotos[1].ubicacion, { lat: 4.6, lng: -74.1, alt: 2600 });
  assert.equal(r.fotos[1].fechaLocal, '2026-03-10 00:00:00 (Bogotá)');
  assert.equal(r.fotos[1].tamanoBytes, 2048);
  assert.equal(r.fotos[0].ubicacion, undefined);
  assert.equal((await api.ok('listar_fotos', { proyecto: 'torre', limite: 3 })).hayMas, false);
});

test('listar_fotos: el rango incluye días completos de Bogotá', async (t) => {
  const api = await connect(t, fakeDrive(baseFiles()).fetchFn);
  const ids = async (range) => (await api.ok('listar_fotos', { proyecto: 'torre', ...range })).fotos.map((f) => f.id);
  assert.deepEqual(await ids({ desde: '2026-03-10', hasta: '2026-03-10' }), ['foto-torre-3', 'foto-torre-2']);
  assert.deepEqual(await ids({ hasta: '2026-03-09' }), ['foto-torre-1']);
  assert.deepEqual(await ids({ desde: '2026-03-11' }), []);
});

test('listar_fotos: rechaza fechas inexistentes, invertidas y límites fuera de rango', async (t) => {
  const api = await connect(t, fakeDrive(baseFiles()).fetchFn);
  for (const desde of ['2026-02-30', '2026-13-01', '10/03/2026', '']) {
    assert.match(await api.fail('listar_fotos', { proyecto: 'torre', desde }), /no es válida/);
  }
  assert.match(await api.fail('listar_fotos', { proyecto: 'torre', desde: '2026-03-02', hasta: '2026-03-01' }), /posterior/);
  await api.fail('listar_fotos', { proyecto: 'torre', limite: 201 });
  await api.fail('listar_fotos', { proyecto: 'torre', limite: 0 });
});

test('una foto recién subida aparece en la siguiente consulta (sin caché)', async (t) => {
  const files = baseFiles();
  const api = await connect(t, fakeDrive(files).fetchFn);
  assert.equal((await api.ok('ultima_foto')).foto.id, 'foto-norte-1');
  files.push(photo('foto-nueva-1', 'nueva.jpg', 'p-sur', '2026-06-01T00:00:00.000Z'));
  const { foto } = await api.ok('ultima_foto');
  assert.equal(foto.id, 'foto-nueva-1');
  assert.equal(foto.proyecto, 'Edificio Sur');
  assert.equal((await api.ok('ultima_foto', { proyecto: 'TORRE' })).foto.id, 'foto-torre-3');
});

test('ultima_foto compara entre más proyectos de los que caben en una consulta', async (t) => {
  const files = [folder('root-sti', 'STI-Fotos', 'root')];
  for (let i = 0; i < 95; i++) files.push(folder(`p${i}`, `Obra ${i}`, 'root-sti'));
  files.push(photo('vieja-00001', 'a.jpg', 'p0', '2026-01-01T00:00:00.000Z'));
  files.push(photo('nueva-00001', 'b.jpg', 'p94', '2026-02-01T00:00:00.000Z'));
  const api = await connect(t, fakeDrive(files).fetchFn);
  assert.equal((await api.ok('ultima_foto')).foto.id, 'nueva-00001');
});

test('proyecto: exacto gana a parcial; ambiguo o inexistente lista candidatos', async (t) => {
  const files = [...baseFiles(), folder('p-torre-2', 'Torre Médica 2', 'root-sti')];
  const api = await connect(t, fakeDrive(files).fetchFn);
  assert.equal((await api.ok('listar_fotos', { proyecto: 'TORRE MÉDICA' })).proyecto.id, 'p-torre');
  const ambiguous = await api.fail('listar_fotos', { proyecto: 'edificio' });
  assert.match(ambiguous, /Edificio Norte/);
  assert.match(ambiguous, /Edificio Sur/);
  assert.match(await api.fail('ultima_foto', { proyecto: 'xyz' }), /Proyectos disponibles.*Torre Médica/);
});

test('carpetas duplicadas con el mismo nombre se consultan juntas', async (t) => {
  const files = [...baseFiles(), folder('p-torre-dup', 'Torre Médica', 'root-sti'),
    photo('foto-dup-001', 'dup.jpg', 'p-torre-dup', '2026-07-01T00:00:00.000Z')];
  const api = await connect(t, fakeDrive(files).fetchFn);
  assert.equal((await api.ok('listar_fotos', { proyecto: 'Torre Médica' })).total, 4);
});

test('obtener_enlace por nombre exacto, parcial e ID', async (t) => {
  const { calls, fetchFn } = fakeDrive(baseFiles());
  const api = await connect(t, fetchFn);
  assert.equal((await api.ok('obtener_enlace', { nombre: 'STI_Torre_A_001.jpg' })).fotos[0].id, 'foto-torre-1');
  assert.equal((await api.ok('obtener_enlace', { nombre: 'torre_b' })).fotos[0].id, 'foto-torre-2');
  assert.equal((await api.ok('obtener_enlace', { id: 'foto-norte-1' })).fotos[0].proyecto, 'Edificio Norte');
  await api.fail('obtener_enlace', { nombre: 'privada' });
  assert.match(await api.fail('obtener_enlace', { id: 'foto-privada' }), /ninguna foto de STI-Cam/);
  assert.match(await api.fail('obtener_enlace', { id: 'hoja-torre' }), /ninguna foto/);
  assert.match(await api.fail('obtener_enlace', { id: 'no-existe-1' }), /ninguna foto/);
  assert.match(await api.fail('obtener_enlace', {}), /solo uno/);
  assert.match(await api.fail('obtener_enlace', { id: 'foto-norte-1', nombre: 'x' }), /solo uno/);
  const before = calls.length;
  assert.match(await api.fail('obtener_enlace', { id: '../../about?x=1' }), /no es válido/);
  assert.equal(calls.length, before);
});

test('obtener_enlace limita las coincidencias parciales', async (t) => {
  const files = baseFiles();
  for (let i = 0; i < 25; i++) files.push(photo(`serie-foto-${i}`, `serie_${i}.jpg`, 'p-sur', new Date(Date.UTC(2026, 0, i + 1)).toISOString()));
  const api = await connect(t, fakeDrive(files, { serverPage: 7 }).fetchFn);
  const r = await api.ok('obtener_enlace', { nombre: 'serie' });
  assert.equal(r.fotos.length, 20);
  assert.equal(r.hayMas, true);
});

test('hoja_proyecto: enlace, comillas y barras escapadas, y hoja ausente', async (t) => {
  const { calls, fetchFn } = fakeDrive(baseFiles());
  const api = await connect(t, fetchFn);
  assert.equal((await api.ok('hoja_proyecto', { proyecto: 'torre' })).hoja.enlace, 'https://docs.google.com/spreadsheets/d/hoja-torre/edit');
  assert.equal((await api.ok('hoja_proyecto', { proyecto: "o'neil" })).hoja.id, 'hoja-quote');
  assert.ok(calls.at(-1).url.searchParams.get('q').includes("name='STI_000_O\\'Neil \\\\ Sede'"));
  assert.match(await api.fail('hoja_proyecto', { proyecto: 'norte' }), /todavía no tiene hoja/);
});

test('401: renueva una sola vez y luego pide login', async (t) => {
  const { fetchFn } = fakeDrive(baseFiles());
  const rejected = [];
  const getToken = async (o) => { if (o?.rejected) rejected.push(o.rejected); return o?.rejected ? 'nuevo' : 'viejo'; };
  const guarded = (accept) => async (url, init) =>
    init.headers.Authorization === accept ? fetchFn(url, init) : json({}, 401);

  const good = await connect(t, guarded('Bearer nuevo'), getToken);
  await good.ok('listar_proyectos');
  assert.ok(rejected.every((x) => x === 'viejo'));

  rejected.length = 0;
  const bad = await connect(t, guarded('ninguno'), getToken);
  assert.match(await bad.fail('listar_proyectos'), /pnpm run login/);
  assert.equal(rejected.length, 1);
});

test('errores de Drive y de red con mensajes claros', async (t) => {
  const run = async (fetchFn) => (await connect(t, fetchFn)).fail('listar_proyectos');
  assert.match(await run(async () => json({ error: { errors: [{ reason: 'accessNotConfigured' }] } }, 403)), /no está habilitada/);
  assert.match(await run(async () => json({ error: { errors: [{ reason: 'userRateLimitExceeded' }] } }, 403)), /limitando/);
  assert.match(await run(async () => new Response('<html>', { status: 502 })), /HTTP 502/);
  assert.match(await run(async () => { throw new TypeError('fetch failed'); }), /conexión a internet/);
  assert.match(await run(async () => { throw new DOMException('t', 'TimeoutError'); }), /tardó demasiado/);
});
