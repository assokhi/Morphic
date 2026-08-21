/**
 * sLime Meet signaling server — entry point.
 *
 * Composition only: this file builds the object graph and starts listening.
 * All behaviour lives in the modules it wires together.
 *
 *   HTTP  ──▶ createHttpApp   (static client + /healthz)
 *   WS    ──▶ attachSignaling (room admission + SDP/ICE relay)
 *   state ──▶ RoomManager     (in-memory room registry)
 */

const http = require('http');
const { Server } = require('socket.io');

const { config } = require('./config');
const { logger } = require('./utils/logger');
const { RoomManager } = require('./rooms/roomManager');
const { createHttpApp } = require('./http/createHttpApp');
const { attachSignaling } = require('./signaling');

/**
 * Build the fully wired server without starting it — the seam integration
 * tests bind to an ephemeral port through.
 *
 * @returns {{ server: import('http').Server, io: Server, roomManager: RoomManager }}
 */
function createServer() {
  const roomManager = new RoomManager();
  const app = createHttpApp({ roomManager });
  const server = http.createServer(app);
  const io = new Server(server, config.socketIo);

  attachSignaling(io, roomManager);

  return { server, io, roomManager };
}

/**
 * Start listening and install signal handlers for a clean shutdown.
 *
 * @param {number} [port]
 * @returns {import('http').Server}
 */
function start(port = config.port) {
  const { server, io } = createServer();

  server.listen(port, () => {
    logger.info(`sLime Meet signaling server running on http://localhost:${port}`);
  });

  // Close sockets before the process exits so clients see a clean disconnect
  // and reconnect instead of hanging on a half-open connection.
  const shutdown = (signal) => {
    logger.info(`${signal} received — shutting down`);
    io.close(() => server.close(() => process.exit(0)));
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));

  return server;
}

// Only auto-start when executed directly, so tests can import `createServer`.
if (require.main === module) start();

module.exports = { createServer, start };
