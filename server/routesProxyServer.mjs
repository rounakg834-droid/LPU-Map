/**
 * Standalone Backend Proxy Server for Google Routes API (v2 Compute Routes).
 * Deploy this server (e.g., Render, Railway, Cloud Run, Fly.io) with
 * GOOGLE_MAPS_ROUTES_API_KEY configured in server environment variables,
 * then set VITE_BACKEND_API_URL to this server's HTTPS URL.
 */

import http from 'http';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { handleGoogleRoutesHttpRequest } from './routesProxyHandler.mjs';
import { handleValhallaRouteHttpRequest } from './valhallaProxyHandler.mjs';
import { handleSharesHttpRequest } from './sharesHandler.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load server-only .env if present (never commits secrets to GitHub)
function loadLocalEnvFile() {
  const envPath = path.resolve(__dirname, '../.env');
  if (!fs.existsSync(envPath)) return;
  try {
    const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq <= 0) continue;
      const key = trimmed.slice(0, eq).trim();
      const val = trimmed.slice(eq + 1).trim().replace(/^['"]|['"]$/g, '');
      if (key && !(key in process.env)) {
        process.env[key] = val;
      }
    }
  } catch (err) {
    console.warn('Could not read local .env file:', err?.message);
  }
}

loadLocalEnvFile();

const PORT = Number(process.env.PORT || 8787);
const ALLOWED_ORIGIN = process.env.ALLOWED_ORIGIN || '*';
const SHARES_DB_FILE = path.resolve(__dirname, '../.campus_events_db.json');
const sseClients = new Set();

function getSharesDB() {
  try {
    if (fs.existsSync(SHARES_DB_FILE)) {
      const data = JSON.parse(fs.readFileSync(SHARES_DB_FILE, 'utf-8'));
      if (!data.shares) data.shares = [];
      return data;
    }
  } catch (e) {
    console.warn('Error reading shares DB:', e?.message);
  }
  return { events: [], metadata: [], reports: [], closures: [], shares: [], locationCorrections: [] };
}

function saveSharesDB(data) {
  try {
    fs.writeFileSync(SHARES_DB_FILE, JSON.stringify(data, null, 2), 'utf-8');
  } catch (e) {
    console.warn('Error saving shares DB:', e?.message);
  }
}

function broadcastSSE(type, payload) {
  const msg = `data: ${JSON.stringify({ type, payload, timestamp: Date.now() })}\n\n`;
  for (const client of Array.from(sseClients)) {
    try {
      client.write(msg);
    } catch {
      sseClients.delete(client);
    }
  }
}

const server = http.createServer((req, res) => {
  const rawUrl = req.url || '';
  const cleanUrl = rawUrl.split('?')[0].replace(/^\/LPU-Map/, '');
  const fullPathUrl = rawUrl.replace(/^\/LPU-Map/, '');

  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': ALLOWED_ORIGIN,
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    });
    res.end();
    return;
  }

  if (cleanUrl === '/api/google-routes/health' && req.method === 'GET') {
    const keyConfigured = Boolean(
      process.env.GOOGLE_MAPS_ROUTES_API_KEY &&
      process.env.GOOGLE_MAPS_ROUTES_API_KEY.trim().length > 8
    );
    res.writeHead(200, {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': ALLOWED_ORIGIN,
    });
    res.end(JSON.stringify({ ok: true, service: 'google-routes-proxy', keyConfigured }));
    return;
  }

  if (cleanUrl === '/api/google-routes/compute' && req.method === 'POST') {
    handleGoogleRoutesHttpRequest(req, res, {
      apiKey: process.env.GOOGLE_MAPS_ROUTES_API_KEY,
    });
    return;
  }

  if (cleanUrl === '/api/valhalla/health' && req.method === 'GET') {
    res.writeHead(200, {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': ALLOWED_ORIGIN,
    });
    res.end(JSON.stringify({
      ok: true,
      service: 'valhalla-proxy',
      configured: Boolean(process.env.VALHALLA_BASE_URL?.trim()),
    }));
    return;
  }

  if (cleanUrl === '/api/valhalla/route' && req.method === 'POST') {
    handleValhallaRouteHttpRequest(req, res, {
      baseUrl: process.env.VALHALLA_BASE_URL,
      allowedOrigin: ALLOWED_ORIGIN,
      timeoutMs: process.env.VALHALLA_TIMEOUT_MS,
    });
    return;
  }

  if (cleanUrl === '/api/events/stream') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'Access-Control-Allow-Origin': ALLOWED_ORIGIN,
    });
    res.write(`data: ${JSON.stringify({ type: 'CONNECTED', timestamp: Date.now() })}\n\n`);
    sseClients.add(res);
    req.on('close', () => {
      sseClients.delete(res);
    });
    return;
  }

  if (cleanUrl.startsWith('/api/shares')) {
    void handleSharesHttpRequest(req, res, {
      url: fullPathUrl,
      getDB: getSharesDB,
      saveDB: saveSharesDB,
      broadcastSSE,
      allowedOrigin: ALLOWED_ORIGIN,
    });
    return;
  }

  res.writeHead(404, {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': ALLOWED_ORIGIN,
  });
  res.end(JSON.stringify({ error: 'Not Found' }));
});

server.listen(PORT, () => {
  const hasKey = Boolean(process.env.GOOGLE_MAPS_ROUTES_API_KEY?.trim());
  console.log(`Google Routes Proxy listening on http://localhost:${PORT} (API key configured: ${hasKey})`);
});
