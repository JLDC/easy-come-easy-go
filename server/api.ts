import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { basename, join } from 'node:path';
import type { Plugin, ViteDevServer } from 'vite';
import { buildTaxonomy } from '../src/lib/categorize.ts';
import { parseRaiffeisenCsv } from '../src/lib/parse.ts';
import { isRevolutCsv, parseRevolutCsv } from '../src/lib/revolut.ts';
import { isVisecaCsv, parseVisecaCsv } from '../src/lib/viseca.ts';
import { CONFIG_FILE, loadData, OVERRIDES_FILE, RAW_DIR, readConfig, readOverrides, writeOverrides } from './load.ts';

const MAX_UPLOAD = 20 * 1024 * 1024;

function send(res: ServerResponse, status: number, body: unknown) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > MAX_UPLOAD) {
        reject(new Error('upload too large'));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

/** Only accept requests from this machine's own page, so another site open in the browser cannot write here. */
function sameOrigin(req: IncomingMessage): boolean {
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    return new URL(origin).host === req.headers.host;
  } catch {
    return false;
  }
}

async function handle(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
  const url = new URL(req.url ?? '/', 'http://localhost');
  if (!url.pathname.startsWith('/api/')) return false;
  if (req.method !== 'GET' && !sameOrigin(req)) {
    send(res, 403, { error: 'cross-origin request refused' });
    return true;
  }
  try {
    if (req.method === 'GET' && url.pathname === '/api/data') {
      send(res, 200, loadData());
      return true;
    }

    if (req.method === 'POST' && url.pathname === '/api/overrides') {
      const body = JSON.parse((await readBody(req)).toString('utf8')) as {
        scope: 'merchant' | 'transaction';
        key: string;
        category: string | null;
      };
      const taxonomy = buildTaxonomy(readConfig().taxonomy);
      if (body.category !== null && !taxonomy.byCategory.has(body.category)) {
        send(res, 400, { error: `unknown category ${body.category}` });
        return true;
      }
      if (!body.key || (body.scope !== 'merchant' && body.scope !== 'transaction')) {
        send(res, 400, { error: 'scope and key required' });
        return true;
      }
      const o = readOverrides();
      const table = body.scope === 'merchant' ? o.merchants : o.transactions;
      if (body.category === null) delete table[body.key];
      else table[body.key] = { category: body.category };
      writeOverrides(o);
      send(res, 200, o);
      return true;
    }

    if (req.method === 'PUT' && url.pathname === '/api/import') {
      const name = basename(url.searchParams.get('name') ?? '').replace(/[^\w.\- ]/g, '_');
      if (!name.toLowerCase().endsWith('.csv')) {
        send(res, 400, { error: 'expected a .csv file' });
        return true;
      }
      const buf = await readBody(req);
      let text: string;
      try {
        text = new TextDecoder('utf-8', { fatal: true }).decode(buf);
      } catch {
        text = new TextDecoder('latin1').decode(buf);
      }
      // Throws on a file that is neither a Raiffeisen export, a Viseca card export nor a Revolut statement.
      const rows = isVisecaCsv(text)
        ? parseVisecaCsv(text, name)
        : isRevolutCsv(text)
          ? parseRevolutCsv(text, name)
          : parseRaiffeisenCsv(text, name);
      if (!existsSync(RAW_DIR)) mkdirSync(RAW_DIR, { recursive: true });
      let target = join(RAW_DIR, name);
      for (let i = 2; existsSync(target); i++) target = join(RAW_DIR, name.replace(/\.csv$/i, ` (${i}).csv`));
      writeFileSync(target, buf);
      send(res, 200, { saved: basename(target), rows: rows.length });
      return true;
    }

    send(res, 404, { error: 'not found' });
  } catch (e) {
    send(res, 500, { error: e instanceof Error ? e.message : String(e) });
  }
  return true;
}

const middleware = (req: IncomingMessage, res: ServerResponse, next: () => void) => {
  handle(req, res).then((done) => done || next(), next);
};

/** Serves /api/* from the Vite server and tells open pages to reload data when exports or config change. */
export function accountingApi(): Plugin {
  return {
    name: 'accounting-api',
    configureServer(server: ViteDevServer) {
      server.middlewares.use(middleware);
      server.watcher.add([RAW_DIR, CONFIG_FILE, OVERRIDES_FILE]);
      const notify = (file: string) => {
        if (file.startsWith(RAW_DIR) || file === CONFIG_FILE) {
          server.ws.send({ type: 'custom', event: 'accounting:changed', data: { file: basename(file) } });
        }
      };
      server.watcher.on('add', notify);
      server.watcher.on('change', notify);
      server.watcher.on('unlink', notify);
    },
    configurePreviewServer(server) {
      server.middlewares.use(middleware);
    },
  };
}
