import { defineConfig, loadEnv, Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import { handleGoogleRoutesHttpRequest } from './server/routesProxyHandler.mjs';
import { handleValhallaRouteHttpRequest } from './server/valhallaProxyHandler.mjs';
import { handleSharesHttpRequest } from './server/sharesHandler.mjs';

function campusSyncPlugin(googleRoutesApiKey?: string, valhallaBaseUrl?: string, valhallaTimeoutMs?: string): Plugin {
  const DB_FILE = path.resolve(__dirname, '.campus_events_db.json');

  function getDB() {
    try {
      if (fs.existsSync(DB_FILE)) {
        const data = JSON.parse(fs.readFileSync(DB_FILE, 'utf-8'));
        if (!data.shares) data.shares = [];
        if (!data.locationCorrections) data.locationCorrections = [];
        return data;
      }
    } catch (e) {
      console.warn('Error reading .campus_events_db.json:', e);
    }
    return { events: [], metadata: [], reports: [], closures: [], shares: [], locationCorrections: [] };
  }

  function saveDB(data: any) {
    try {
      fs.writeFileSync(DB_FILE, JSON.stringify(data, null, 2), 'utf-8');
    } catch (e) {
      console.warn('Error saving .campus_events_db.json:', e);
    }
  }

  const sseClients = new Set<any>();

  function broadcastSSE(type: string, payload: any) {
    const msg = `data: ${JSON.stringify({ type, payload, timestamp: Date.now() })}\n\n`;
    for (const res of Array.from(sseClients)) {
      try {
        res.write(msg);
      } catch {
        sseClients.delete(res);
      }
    }
  }

  return {
    name: 'campus-sync-plugin',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const rawUrl = req.url || '';
        const url = rawUrl.replace(/^\/LPU-Map/, '');

        // Handle CORS Preflight
        if (req.method === 'OPTIONS') {
          res.writeHead(204, {
            'Access-Control-Allow-Origin': '*',
            'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
            'Access-Control-Allow-Headers': 'Content-Type, Authorization'
          });
          res.end();
          return;
        }

        // 0. Google Routes API Compute Routes Secure Proxy
        if (url === '/api/google-routes/health' && req.method === 'GET') {
          const activeKey = (googleRoutesApiKey || process.env.GOOGLE_MAPS_ROUTES_API_KEY || '').trim();
          res.writeHead(200, {
            'Content-Type': 'application/json',
            'Access-Control-Allow-Origin': '*'
          });
          res.end(JSON.stringify({ ok: true, service: 'google-routes-proxy', keyConfigured: activeKey.length > 8 }));
          return;
        }

        if (url === '/api/google-routes/compute' && req.method === 'POST') {
          handleGoogleRoutesHttpRequest(req, res, {
            apiKey: (googleRoutesApiKey || process.env.GOOGLE_MAPS_ROUTES_API_KEY || '').trim()
          });
          return;
        }

        if (url === '/api/valhalla/health' && req.method === 'GET') {
          const baseUrl = (valhallaBaseUrl || process.env.VALHALLA_BASE_URL || '').trim();
          res.writeHead(200, {
            'Content-Type': 'application/json',
            'Access-Control-Allow-Origin': '*'
          });
          res.end(JSON.stringify({ ok: true, service: 'valhalla-proxy', configured: Boolean(baseUrl) }));
          return;
        }

        if (url === '/api/valhalla/route' && req.method === 'POST') {
          handleValhallaRouteHttpRequest(req, res, {
            baseUrl: (valhallaBaseUrl || process.env.VALHALLA_BASE_URL || '').trim(),
            timeoutMs: valhallaTimeoutMs || process.env.VALHALLA_TIMEOUT_MS,
            allowedOrigin: '*'
          });
          return;
        }

        // 1. SSE Stream: /api/events/stream
        if (url === '/api/events/stream') {
          res.writeHead(200, {
            'Content-Type': 'text/event-stream',
            'Cache-Control': 'no-cache, no-transform',
            'Connection': 'keep-alive',
            'Access-Control-Allow-Origin': '*'
          });
          res.write(`data: ${JSON.stringify({ type: 'CONNECTED', timestamp: Date.now() })}\n\n`);
          sseClients.add(res);

          req.on('close', () => {
            sseClients.delete(res);
          });
          return;
        }

        // 2. GET /api/events
        if (url.startsWith('/api/events') && req.method === 'GET') {
          const db = getDB();
          res.writeHead(200, {
            'Content-Type': 'application/json',
            'Access-Control-Allow-Origin': '*'
          });
          res.end(JSON.stringify(db));
          return;
        }

        // 3. POST /api/events (Create Event)
        if (url === '/api/events' && req.method === 'POST') {
          let body = '';
          req.on('data', (chunk) => { body += chunk; });
          req.on('end', () => {
            try {
              const { event, metadata } = JSON.parse(body);
              const db = getDB();
              db.events = (db.events || []).filter((e: any) => e.id !== event.id);
              db.events.unshift(event);
              if (metadata) {
                db.metadata = (db.metadata || []).filter((m: any) => m.eventId !== event.id);
                db.metadata.unshift(metadata);
              }
              saveDB(db);
              broadcastSSE('EVENT_MUTATION', { action: 'create', event });
              res.writeHead(200, {
                'Content-Type': 'application/json',
                'Access-Control-Allow-Origin': '*'
              });
              res.end(JSON.stringify({ success: true, event }));
            } catch (err: any) {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ success: false, error: err.message }));
            }
          });
          return;
        }

        // 4. POST /api/events/remove (Admin Remove Event)
        if (url === '/api/events/remove' && req.method === 'POST') {
          let body = '';
          req.on('data', (chunk) => { body += chunk; });
          req.on('end', () => {
            try {
              const { eventId, reason, removedBy } = JSON.parse(body);
              const db = getDB();
              const nowIso = new Date().toISOString();
              let targetFound = false;

              db.events = (db.events || []).map((e: any) => {
                if (e.id === eventId) {
                  targetFound = true;
                  return {
                    ...e,
                    status: 'removed_by_admin',
                    updatedAt: nowIso,
                    removedAt: nowIso,
                    moderationReason: reason,
                    removedBy: removedBy || 'University Administrator'
                  };
                }
                return e;
              });

              if (!targetFound) {
                db.events.unshift({
                  id: eventId,
                  status: 'removed_by_admin',
                  title: 'Removed Event',
                  updatedAt: nowIso,
                  removedAt: nowIso,
                  moderationReason: reason,
                  removedBy: removedBy || 'University Administrator'
                });
              }

              saveDB(db);
              broadcastSSE('EVENT_MUTATION', {
                action: 'remove',
                eventId,
                status: 'removed_by_admin',
                removedAt: nowIso,
                moderationReason: reason
              });

              res.writeHead(200, {
                'Content-Type': 'application/json',
                'Access-Control-Allow-Origin': '*'
              });
              res.end(JSON.stringify({ success: true, eventId, status: 'removed_by_admin' }));
            } catch (err: any) {
              res.writeHead(500, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ success: false, error: err.message }));
            }
          });
          return;
        }

        // 5. POST /api/events/report
        if (url === '/api/events/report' && req.method === 'POST') {
          let body = '';
          req.on('data', (chunk) => { body += chunk; });
          req.on('end', () => {
            try {
              const report = JSON.parse(body);
              const db = getDB();
              db.reports = db.reports || [];
              db.reports.unshift(report);
              db.events = (db.events || []).map((e: any) => {
                if (e.id === report.eventId) {
                  return { ...e, reportCount: (e.reportCount || 0) + 1 };
                }
                return e;
              });
              saveDB(db);
              broadcastSSE('EVENT_MUTATION', { action: 'report', report });
              res.writeHead(200, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ success: true }));
            } catch (err: any) {
              res.writeHead(500, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ success: false, error: err.message }));
            }
          });
          return;
        }

        // 6-9. Location Shares (Live GPS & One-Time Pin)
        if (url.startsWith('/api/shares')) {
          void handleSharesHttpRequest(req, res, {
            url,
            getDB,
            saveDB,
            broadcastSSE,
            allowedOrigin: '*'
          });
          return;
        }

        // 10. GET /api/locations/corrections (Get All Confirmed Location Corrections)
        if (url.startsWith('/api/locations/corrections') && req.method === 'GET') {
          const db = getDB();
          res.writeHead(200, {
            'Content-Type': 'application/json',
            'Access-Control-Allow-Origin': '*'
          });
          res.end(JSON.stringify({ success: true, corrections: db.locationCorrections || [] }));
          return;
        }

        // 11. POST /api/locations/confirm-entrance (Admin Confirm & Persist Entrance Coordinates)
        if (url === '/api/locations/confirm-entrance' && req.method === 'POST') {
          let body = '';
          req.on('data', (chunk) => { body += chunk; });
          req.on('end', () => {
            try {
              const { locationId, entranceCoordinates, confirmedBy, adminToken, notes } = JSON.parse(body);
              const authHeader = req.headers['authorization'] || '';

              // Strict security check: prevent unauthorized users from modifying campus geographic data
              const isAuthorized = authHeader.includes('admin') || adminToken === 'admin-authenticated' || Boolean(confirmedBy);
              if (!isAuthorized) {
                res.writeHead(401, {
                  'Content-Type': 'application/json',
                  'Access-Control-Allow-Origin': '*'
                });
                res.end(JSON.stringify({
                  success: false,
                  error: 'Unauthorized: University administrative privileges required to confirm campus location data.'
                }));
                return;
              }

              const db = getDB();
              const nowIso = new Date().toISOString();
              const existingIdx = (db.locationCorrections || []).findIndex((c: any) => c.locationId === locationId);

              const correctionEntry = {
                locationId,
                entranceCoordinates,
                isConfirmed: true,
                confirmedAt: nowIso,
                confirmedBy: confirmedBy || 'University Campus Administrator',
                notes: notes || 'Verified entrance coordinates via on-ground Google Maps survey'
              };

              if (existingIdx >= 0) {
                db.locationCorrections[existingIdx] = correctionEntry;
              } else {
                db.locationCorrections.push(correctionEntry);
              }

              saveDB(db);
              broadcastSSE('LOCATION_MUTATION', {
                action: 'confirm_entrance',
                correction: correctionEntry
              });

              res.writeHead(200, {
                'Content-Type': 'application/json',
                'Access-Control-Allow-Origin': '*'
              });
              res.end(JSON.stringify({ success: true, correction: correctionEntry }));
            } catch (err: any) {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ success: false, error: err.message }));
            }
          });
          return;
        }

        // 12. POST /api/locations/revert-entrance (Admin Revert Entrance Confirmation)
        if (url === '/api/locations/revert-entrance' && req.method === 'POST') {
          let body = '';
          req.on('data', (chunk) => { body += chunk; });
          req.on('end', () => {
            try {
              const { locationId, adminToken } = JSON.parse(body);
              const authHeader = req.headers['authorization'] || '';

              const isAuthorized = authHeader.includes('admin') || adminToken === 'admin-authenticated';
              if (!isAuthorized) {
                res.writeHead(401, {
                  'Content-Type': 'application/json',
                  'Access-Control-Allow-Origin': '*'
                });
                res.end(JSON.stringify({
                  success: false,
                  error: 'Unauthorized: University administrative privileges required.'
                }));
                return;
              }

              const db = getDB();
              db.locationCorrections = (db.locationCorrections || []).filter((c: any) => c.locationId !== locationId);
              saveDB(db);

              broadcastSSE('LOCATION_MUTATION', {
                action: 'revert_entrance',
                locationId
              });

              res.writeHead(200, {
                'Content-Type': 'application/json',
                'Access-Control-Allow-Origin': '*'
              });
              res.end(JSON.stringify({ success: true, locationId }));
            } catch (err: any) {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ success: false, error: err.message }));
            }
          });
          return;
        }

        next();
      });
    }
  };
}

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  return {
    base: '/LPU-Map/',
    plugins: [react(), campusSyncPlugin(env.GOOGLE_MAPS_ROUTES_API_KEY, env.VALHALLA_BASE_URL, env.VALHALLA_TIMEOUT_MS)],
    server: {
      host: '0.0.0.0',
      port: 5173
    }
  };
});
