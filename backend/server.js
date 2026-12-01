const { createServer } = require('node:http');
const { readFile } = require('node:fs/promises');
const { extname, resolve, sep } = require('node:path');
const { loadSources, scrape } = require('./scraper');

const cache = new Map();
const pending = new Map();
const maxAge = 5 * 60 * 1000;
const timestamp = () => new Date().toISOString();

async function refresh(source, force) {
  const key = JSON.stringify(source);
  const previous = cache.get(source.id);
  if (!force && previous?.key === key && Date.now() - Date.parse(previous.timestamp) < maxAge) {
    return previous.data;
  }
  if (pending.has(key)) return pending.get(key);

  const operation = scrape(source).then(data => {
    cache.set(source.id, { key, data, timestamp: timestamp() });
    return data;
  }).finally(() => pending.delete(key));
  pending.set(key, operation);
  return operation;
}

function cached(source) {
  const entry = cache.get(source.id);
  return entry?.key === JSON.stringify(source) ? entry : { data: [], timestamp: null };
}

function csv(data) {
  if (!data.length) return 'no data available';
  const fields = [...new Set(data.flatMap(row => Object.keys(row)))].sort();
  const cell = value => {
    const text = String(value ?? '');
    const safe = /^[\s]*[=+@-]|^[\t\r\n]/.test(text) ? "'" + text : text;
    return '"' + safe.replaceAll('"', '""') + '"';
  };
  return [fields.map(cell).join(','), ...data.map(row => fields.map(field => cell(row[field])).join(','))].join('\r\n');
}


const buildDirectory = resolve(__dirname, '..', 'build');
const contentTypes = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.ico', 'image/x-icon'],
  ['.png', 'image/png'],
  ['.svg', 'image/svg+xml']
]);

async function serveDashboard(pathname, res, reply) {
  let file;
  try {
    file = resolve(buildDirectory, '.' + decodeURIComponent(pathname === '/' ? '/index.html' : pathname));
  } catch {
    return reply(400, { success: false, error: 'Invalid path' });
  }
  if (!file.startsWith(buildDirectory + sep)) {
    return reply(404, { success: false, error: 'File not found' });
  }
  try {
    const content = await readFile(file);
    res.writeHead(200, {
      'Content-Type': contentTypes.get(extname(file)) || 'application/octet-stream',
      'X-Content-Type-Options': 'nosniff'
    });
    res.end(content);
  } catch (error) {
    if (['ENOENT', 'ENOTDIR', 'EISDIR'].includes(error.code)) {
      return reply(404, {
        success: false,
        error: pathname === '/' ? 'Dashboard build missing. Run npm run build first.' : 'File not found'
      });
    }
    throw error;
  }
}

const server = createServer(async (req, res) => {
  const reply = (status, body) => {
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': process.env.DASHBOARD_ORIGIN || '*'
    });
    res.end(JSON.stringify(body));
  };

  try {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': process.env.DASHBOARD_ORIGIN || '*',
        'Access-Control-Allow-Methods': 'GET, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type'
      });
      return res.end();
    }
    if (req.method !== 'GET') return reply(405, { success: false, error: 'Method not allowed' });

    const { pathname, searchParams } = new URL(req.url, 'http://localhost');
    if (!pathname.startsWith('/api/')) return await serveDashboard(pathname, res, reply);
    const sources = await loadSources();
    const ok = body => reply(200, { success: true, ...body });
    const force = searchParams.get('force')?.toLowerCase() === 'true';
    if (pathname === '/api/health') {
      return ok({ status: 'healthy', scrapers_loaded: sources.size, timestamp: timestamp() });
    }
    if (pathname === '/api/scrapers') {
      return reply(200, Object.fromEntries([...sources].map(([id, source]) =>
        [id, { name: id, display_name: source.name }]
      )));
    }
    if (pathname === '/api/scrape/all') {
      const data = Object.create(null);
      const errors = Object.create(null);
      for (const [id, source] of sources) {
        try {
          data[id] = await refresh(source, force);
        } catch (error) {
          errors[id] = error.message;
          data[id] = cached(source).data;
        }
      }
      return ok({ data, errors, timestamp: timestamp() });
    }
    const sourceRoute = pathname.match(/^\/api\/(scrape|data)\/([^/]+)$/);
    if (sourceRoute) {
      const [, action, id] = sourceRoute;
      const source = sources.get(id);
      if (!source) return reply(400, { success: false, error: `Unknown source: ${id}` });
      if (action === 'data') {
        const { data, timestamp } = cached(source);
        return ok({ source: id, data, timestamp });
      }
      try {
        return ok({ source: id, data: await refresh(source, force), timestamp: timestamp() });
      } catch (error) {
        return reply(502, { success: false, source: id, error: error.message });
      }
    }
    if (pathname === '/api/stats') {
      const stats = Object.fromEntries([...sources].map(([id, source]) => {
        const entry = cached(source);
        return [id, {
          count: entry.data.length, cached: Boolean(entry.timestamp),
          last_updated: entry.timestamp, display_name: source.name
        }];
      }));
      return ok({ stats, timestamp: timestamp() });
    }
    if (pathname === '/api/export/json' || pathname === '/api/export/csv') {
      const results = [...sources.values()].flatMap(source => cached(source).data);
      const asCsv = pathname.endsWith('/csv');
      return ok({
        data: asCsv ? csv(results) : results, count: results.length,
        ...(asCsv ? { format: 'csv' } : {}), timestamp: timestamp()
      });
    }
    return reply(404, { success: false, error: 'Route not found' });
  } catch (error) {
    return reply(500, { success: false, error: error.message });
  }
});

const port = Number(process.env.PORT || 5000);
const host = process.env.HOST || 'localhost';
server.listen(port, host, () => console.log(`Tender dashboard listening on http://${host}:${port}`));
