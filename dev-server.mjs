import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 5177);
const UPSTREAM_API = process.env.UPSTREAM_API_URL || 'https://54.82.137.170';
const UPSTREAM_VOICE = process.env.UPSTREAM_VOICE_URL || 'http://127.0.0.1:8001';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.glb': 'model/gltf-binary',
};

const insecureAgent = new https.Agent({ rejectUnauthorized: false });

function proxyRequest(req, res, prefix, upstream) {
  const targetPath = req.url.slice(prefix.length) || '/';
  const target = new URL(targetPath, upstream);
  const client = target.protocol === 'https:' ? https : http;
  const headers = { ...req.headers, host: target.host };
  delete headers['content-length'];

  const proxyReq = client.request(
    target,
    {
      method: req.method,
      headers,
      agent: target.protocol === 'https:' ? insecureAgent : undefined,
      timeout: 20000,
    },
    (proxyRes) => {
      res.writeHead(proxyRes.statusCode || 502, {
        ...proxyRes.headers,
        'access-control-allow-origin': '*',
      });
      proxyRes.pipe(res);
    },
  );

  proxyReq.on('error', (err) => {
    res.writeHead(502, { 'content-type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ detail: 'Proxy error', message: err.message }));
  });

  req.pipe(proxyReq);
}

const server = http.createServer((req, res) => {
  if (!req.url) {
    res.writeHead(400);
    res.end();
    return;
  }

  if (req.url.startsWith('/api/')) {
    proxyRequest(req, res, '/api', UPSTREAM_API);
    return;
  }

  if (req.url.startsWith('/voice-api/')) {
    proxyRequest(req, res, '/voice-api', UPSTREAM_VOICE);
    return;
  }

  const cleanPath = req.url.split('?')[0];
  const relPath = cleanPath === '/' ? 'index.html' : cleanPath.replace(/^\/+/, '');
  const fullPath = path.resolve(__dirname, relPath);

  if (!fullPath.startsWith(__dirname) || !fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('Not found');
    return;
  }

  const ext = path.extname(fullPath);
  res.writeHead(200, { 'content-type': MIME[ext] || 'application/octet-stream' });
  fs.createReadStream(fullPath).pipe(res);
});

server.listen(PORT, () => {
  console.log(`[practica-5-4] Gemelo Digital CONTROL en http://localhost:${PORT}`);
  console.log(`  /api       -> ${UPSTREAM_API}`);
  console.log(`  /voice-api -> ${UPSTREAM_VOICE}`);
});
