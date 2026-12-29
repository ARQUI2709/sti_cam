import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

test('stdio: arranca sin sesión, lista herramientas e indica cómo conectarse', async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'sti-cam-mcp-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [fileURLToPath(new URL('../src/index.js', import.meta.url))],
    env: { STI_CAM_CONFIG_DIR: dir },
    stderr: 'ignore',
  });
  const client = new Client({ name: 'test', version: '1' });
  client.onerror = (e) => assert.fail(e); // stdout con algo que no sea protocolo
  await client.connect(transport);
  t.after(() => client.close());

  assert.equal((await client.listTools()).tools.length, 5);
  const calls = {
    listar_proyectos: {},
    listar_fotos: { proyecto: 'x' },
    ultima_foto: {},
    obtener_enlace: { nombre: 'x' },
    hoja_proyecto: { proyecto: 'x' },
  };
  for (const [name, args] of Object.entries(calls)) {
    const result = await client.callTool({ name, arguments: args });
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /pnpm run login/);
  }
});
