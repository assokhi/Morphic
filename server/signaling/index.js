/**
 * Signaling composition root — wires every handler group onto each new socket.
 *
 * Adding a signaling feature means writing a `register*Handlers(ctx)` module and
 * listing it here; nothing else in the server needs to change.
 *
 * @typedef {import('socket.io').Server} IoServer
 * @typedef {import('../rooms/roomManager').RoomManager} RoomManager
 */

const { logger } = require('../utils/logger');
const { registerRoomHandlers } = require('./roomHandlers');
const { registerSignalHandlers } = require('./signalHandlers');
const { releaseSocket } = require('./rateLimiter');

/** Handler groups applied to every connection, in order. */
const HANDLER_GROUPS = [registerRoomHandlers, registerSignalHandlers];

/**
 * Attach the signaling protocol to a Socket.IO server.
 *
 * @param {IoServer} io
 * @param {RoomManager} roomManager Shared room state.
 * @returns {void}
 */
function attachSignaling(io, roomManager) {
  io.on('connection', (socket) => {
    logger.debug(`Socket connected: ${socket.id}`);

    /** Per-connection context handed to every handler group. */
    const ctx = { io, socket, roomManager };
    for (const register of HANDLER_GROUPS) register(ctx);

    // Frame counters are per-socket, so they must die with the socket or the
    // Map grows for the life of the process.
    socket.on('disconnect', () => releaseSocket(socket.id));
  });
}

module.exports = { attachSignaling };
