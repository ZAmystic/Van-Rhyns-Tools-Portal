'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const publicRootFiles = new Set(fs.readdirSync(root).filter(file => file.endsWith('.html')));
const publicDirectories = new Set(['assets', 'tools', 'components']);
const envFile = path.join(root, '.env');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (match && !process.env[match[1]]) process.env[match[1]] = match[2].replace(/^['"]|['"]$/g, '');
  }
}
const api = require('../api/user-provisioning');
const types = { '.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.json':'application/json; charset=utf-8','.svg':'image/svg+xml','.png':'image/png','.webp':'image/webp','.jpg':'image/jpeg','.jpeg':'image/jpeg' };
const securityHeaders = {
  'Content-Security-Policy': "default-src 'self'; script-src 'self' https://cdn.jsdelivr.net https://cdnjs.cloudflare.com https://cdn.sheetjs.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: blob:; connect-src 'self' https://*.supabase.co wss://*.supabase.co; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; object-src 'none'",
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
};
if (process.env.RENDER) securityHeaders['Strict-Transport-Security'] = 'max-age=31536000; includeSubDomains';
const server = http.createServer((req,res) => {
  const url = new URL(req.url, `http://${req.headers.host || '127.0.0.1'}`);
  if (url.pathname === '/assets/JavaScript/config.js') {
    const config = {
      SUPABASE_URL: process.env.SUPABASE_URL || '',
      SUPABASE_PUBLISHABLE_KEY: process.env.SUPABASE_PUBLISHABLE_KEY || '',
    };
    res.writeHead(config.SUPABASE_URL && config.SUPABASE_PUBLISHABLE_KEY ? 200 : 503, {
      'Content-Type': 'text/javascript; charset=utf-8',
      'Cache-Control': 'no-store',
      ...securityHeaders,
    });
    res.end(`window.APP_CONFIG = Object.freeze(${JSON.stringify(config)});\n`);
    return;
  }
  if (url.pathname === '/api/user-provisioning') return api(req,res);
  let pathname;
  try { pathname = decodeURIComponent(url.pathname); } catch { res.writeHead(400).end('Bad request'); return; }
  if (pathname === '/') pathname = '/index.html';
  const target = path.resolve(root, `.${pathname}`);
  const relativePath = path.relative(root, target);
  const segments = relativePath.split(path.sep);
  const isRootHtml = segments.length === 1 && publicRootFiles.has(relativePath);
  const isPublicDirectory = publicDirectories.has(segments[0]);
  const containsHiddenPath = segments.some(segment => segment.startsWith('.'));
  if (target === root || target.startsWith(root + path.sep) === false || containsHiddenPath || (!isRootHtml && !isPublicDirectory)) {
    res.writeHead(404).end('Not found');
    return;
  }
  fs.readFile(target, (error, data) => {
    if (error) { res.writeHead(404).end('Not found'); return; }
    res.writeHead(200, { 'Content-Type': types[path.extname(target).toLowerCase()] || 'application/octet-stream', 'Cache-Control':'no-store', ...securityHeaders });
    res.end(data);
  });
});
const port = Number(process.env.PORT || 3000);
server.listen(port, process.env.RENDER ? '0.0.0.0' : '127.0.0.1', () => console.log(`Van Rhyns Portal listening on port ${port}`));
