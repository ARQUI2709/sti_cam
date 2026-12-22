#!/usr/bin/env node
/** Entrada stdio. stdout es exclusivo del protocolo MCP; los logs van a stderr. */
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createTokenGetter } from './auth.js';
import { createDrive } from './drive.js';
import { createServer } from './server.js';

const server = createServer(createDrive({ getToken: createTokenGetter() }));
await server.connect(new StdioServerTransport());
console.error('[sti-cam] Servidor MCP listo.');
