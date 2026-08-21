/**
 * HTTP layer — serves the built client and a health endpoint.
 *
 * Deliberately separate from signaling: in a deployment that puts the static
 * bundle behind a CDN, this module simply is not mounted.
 *
 * @typedef {import('../rooms/roomManager').RoomManager} RoomManager
 */

const express = require('express');
const path = require('path');
const { config } = require('../config');
const { buildIceServers } = require('./iceCredentials');

/**
 * Build the Express application.
 *
 * @param {object} deps
 * @param {RoomManager} deps.roomManager Queried by the health endpoint.
 * @returns {import('express').Express}
 */
function createHttpApp({ roomManager }) {
  const app = express();

  // Liveness + capacity probe. Registered before the SPA catch-all so the
  // wildcard route cannot swallow it.
  app.get('/healthz', (_req, res) => {
    res.json({ status: 'ok', uptimeSeconds: Math.round(process.uptime()), ...roomManager.getStats() });
  });

  // Ephemeral ICE/TURN credentials. Minted per request and short-lived, so a
  // leaked response is worthless within hours and the shared secret never
  // reaches the browser. Registered before the SPA catch-all.
  app.get('/api/ice', (_req, res) => {
    // Never cache: every response carries a distinct, expiring credential.
    res.set('Cache-Control', 'no-store');
    res.json(buildIceServers());
  });

  // Built React bundle.
  app.use(express.static(config.clientDistPath));

  // SPA fallback: any unmatched path returns index.html so client-side room
  // URLs survive a hard refresh.
  app.get('*', (_req, res) => {
    res.sendFile(path.join(config.clientDistPath, 'index.html'));
  });

  return app;
}

module.exports = { createHttpApp };
