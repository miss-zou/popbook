#!/usr/bin/env node
/**
 * Popbook Unified Production Static & API Reverse-Proxy Server (Zero External Dependencies)
 *
 * - Serves Vite production assets from `dist/` with immutable caching & SPA fallback.
 * - Reverse-proxies `/api/v1/*` and `/api/tts*` directly to the Python Cloud Gateway (`127.0.0.1:8090`),
 *   enabling single-port access on both localhost and LAN mobile/tablet devices without CORS issues.
 */

import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const DIST_DIR = path.resolve(ROOT_DIR, process.env.POPBOOK_DIST_DIR || 'dist');

const HOST = process.env.HOST || '0.0.0.0';
const PORT = Number(process.env.PORT || 4173);
const API_UPSTREAM_HOST = process.env.POPBOOK_API_UPSTREAM_HOST || '127.0.0.1';
const API_UPSTREAM_PORT = Number(process.env.POPBOOK_API_PORT || 8090);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.txt': 'text/plain; charset=utf-8',
};

function isApiRoute(urlPath) {
  return (
    urlPath === '/api/tts' ||
    urlPath.startsWith('/api/tts?') ||
    urlPath.startsWith('/api/v1/') ||
    urlPath === '/api/v1'
  );
}

function proxyToCloudGateway(req, res) {
  const upstreamReq = http.request(
    {
      hostname: API_UPSTREAM_HOST,
      port: API_UPSTREAM_PORT,
      path: req.url,
      method: req.method,
      headers: {
        ...req.headers,
        host: `${API_UPSTREAM_HOST}:${API_UPSTREAM_PORT}`,
      },
      timeout: 180000,
    },
    (upstreamRes) => {
      res.writeHead(upstreamRes.statusCode || 502, upstreamRes.headers);
      upstreamRes.pipe(res);
    }
  );

  upstreamReq.on('timeout', () => {
    upstreamReq.destroy(new Error('Upstream gateway timeout'));
  });

  upstreamReq.on('error', (err) => {
    if (!res.headersSent) {
      res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(
        JSON.stringify({
          status: 'ERROR',
          error: 'Cloud gateway upstream unreachable',
          detail: err instanceof Error ? err.message : String(err),
        })
      );
    } else {
      res.end();
    }
  });

  req.pipe(upstreamReq);
}

function serveStaticFile(req, res, filePath, isHashedAsset) {
  fs.stat(filePath, (err, stat) => {
    if (err || !stat.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }

    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    const cacheControl = isHashedAsset
      ? 'public, max-age=31536000, immutable'
      : ext === '.html'
        ? 'no-cache'
        : 'public, max-age=3600';

    const baseHeaders = {
      'Content-Type': contentType,
      'Accept-Ranges': 'bytes',
      'Cache-Control': cacheControl,
      'X-Content-Type-Options': 'nosniff',
    };

    const rangeHeader = typeof req.headers.range === 'string' ? req.headers.range.trim() : '';
    if (rangeHeader && stat.size > 0) {
      const m = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader);
      if (m && (m[1] !== '' || m[2] !== '')) {
        let start;
        let end;
        if (m[1] === '') {
          const suffix = Number.parseInt(m[2], 10);
          start = Math.max(0, stat.size - suffix);
          end = stat.size - 1;
        } else {
          start = Number.parseInt(m[1], 10);
          end = m[2] === '' ? stat.size - 1 : Math.min(stat.size - 1, Number.parseInt(m[2], 10));
        }
        if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= stat.size || start > end) {
          res.writeHead(416, {
            ...baseHeaders,
            'Content-Range': `bytes */${stat.size}`,
          });
          res.end();
          return;
        }
        res.writeHead(206, {
          ...baseHeaders,
          'Content-Range': `bytes ${start}-${end}/${stat.size}`,
          'Content-Length': String(end - start + 1),
        });
        if (req.method === 'HEAD') {
          res.end();
          return;
        }
        const stream = fs.createReadStream(filePath, { start, end });
        stream.on('error', () => {
          if (!res.headersSent) {
            res.writeHead(500);
          }
          res.end();
        });
        stream.pipe(res);
        return;
      }
    }

    res.writeHead(200, {
      ...baseHeaders,
      'Content-Length': String(stat.size),
    });

    if (req.method === 'HEAD') {
      res.end();
      return;
    }

    const stream = fs.createReadStream(filePath);
    stream.on('error', () => {
      if (!res.headersSent) {
        res.writeHead(500);
      }
      res.end();
    });
    stream.pipe(res);
  });
}

const server = http.createServer((req, res) => {
  const rawUrl = req.url || '/';

  if (isApiRoute(rawUrl)) {
    proxyToCloudGateway(req, res);
    return;
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Method Not Allowed');
    return;
  }

  let pathname = '/';
  try {
    pathname = decodeURIComponent(new URL(rawUrl, 'http://127.0.0.1').pathname);
  } catch {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Bad Request');
    return;
  }

  const relativeSafe = pathname.replace(/^\/+/, '');
  const resolvedPath = path.resolve(DIST_DIR, relativeSafe);

  // Strict directory traversal guard
  if (!resolvedPath.startsWith(DIST_DIR)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Forbidden');
    return;
  }

  fs.stat(resolvedPath, (err, stat) => {
    if (!err && stat.isFile()) {
      const isHashedAsset = pathname.startsWith('/assets/');
      serveStaticFile(req, res, resolvedPath, isHashedAsset);
      return;
    }

    // SPA fallback to dist/index.html for client-side routes
    const indexHtml = path.join(DIST_DIR, 'index.html');
    serveStaticFile(req, res, indexHtml, false);
  });
});

server.listen(PORT, HOST, () => {
  console.log(
    `[Popbook Prod Web] Serving dist/ & proxying /api -> http://${API_UPSTREAM_HOST}:${API_UPSTREAM_PORT} on http://${HOST}:${PORT}`
  );
});

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    server.close(() => process.exit(0));
  });
}
