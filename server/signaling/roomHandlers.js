/**
 * Room lifecycle handlers — admission control and membership broadcasts.
 *
 * This is the "mediator" half of the signaling server: it decides who is
 * allowed into a room and tells each side who the other participants are. It
 * never touches audio/video — that is negotiated peer-to-peer afterwards.
 *
 * @typedef {import('socket.io').Server} IoServer
 * @typedef {import('socket.io').Socket} Socket
 * @typedef {import('../rooms/roomManager').RoomManager} RoomManager
 */

const { config } = require('../config');
const { logger } = require('../utils/logger');
const { INBOUND, OUTBOUND } = require('./events');
const { sanitizeJoinRequest } = require('./validators');
const { allowJoin } = require('./rateLimiter');

/**
 * Handle a client's request to enter a room.
 *
 * On success the joiner receives the existing roster (and is expected to send
 * an offer to each member), while existing members are told a peer arrived.
 *
 * @param {{ io: IoServer, socket: Socket, roomManager: RoomManager }} ctx
 * @param {unknown} payload Untrusted `room:join` body.
 * @returns {void}
 */
async function handleJoin({ socket, roomManager }, payload) {
  const request = sanitizeJoinRequest(payload);
  if (!request) {
    logger.warn(`Rejected malformed room:join from ${socket.id}`);
    return;
  }

  // Metered before the room is touched, so a flood costs nothing but a counter
  // increment. Dropped silently for now: reporting it needs a `room:error`
  // wire event, which lands with the shared event contract (P0.17).
  if (!(await allowJoin(socket.handshake.address))) return;

  const { roomId, displayName } = request;

  // Mesh topology cannot absorb more than `maxSize` peers — reject early.
  if (roomManager.getParticipantCount(roomId) >= config.room.maxSize) {
    socket.emit(OUTBOUND.ROOM_FULL, { roomId });
    logger.info(`Room ${roomId} full — rejected ${socket.id}`);
    return;
  }

  // Snapshot the roster *before* adding the joiner, so it excludes them.
  const existingPeers = roomManager.join(roomId, socket.id, displayName);

  // Subscribe to the Socket.IO room so `socket.to(roomId)` reaches the others.
  socket.join(roomId);

  socket.emit(OUTBOUND.ROOM_JOINED, { roomId, peers: existingPeers });
  socket.to(roomId).emit(OUTBOUND.PEER_JOINED, { socketId: socket.id, displayName });

  logger.info(`${displayName} (${socket.id}) joined ${roomId} — ${roomManager.getParticipantCount(roomId)} present`);
}

/**
 * Remove a socket from whichever room it occupies and notify the remaining
 * peers so they can tear down their peer connections.
 *
 * Idempotent: safe to call for a socket that is in no room, which is why both
 * the explicit `room:leave` and the involuntary `disconnect` route here.
 *
 * @param {{ io: IoServer, socket: Socket, roomManager: RoomManager }} ctx
 * @returns {void}
 */
function handleLeave({ socket, roomManager }) {
  const roomId = roomManager.getRoomBySocket(socket.id);
  if (!roomId) return;

  roomManager.leave(roomId, socket.id);
  socket.to(roomId).emit(OUTBOUND.PEER_LEFT, { socketId: socket.id });
  socket.leave(roomId);

  logger.info(`${socket.id} left ${roomId}`);
}

/**
 * Bind every room-lifecycle listener onto a freshly connected socket.
 *
 * @param {{ io: IoServer, socket: Socket, roomManager: RoomManager }} ctx
 * @returns {void}
 */
function registerRoomHandlers(ctx) {
  ctx.socket.on(INBOUND.ROOM_JOIN, (payload) => handleJoin(ctx, payload));
  ctx.socket.on(INBOUND.ROOM_LEAVE, () => handleLeave(ctx));
  ctx.socket.on(INBOUND.DISCONNECT, () => handleLeave(ctx));
}

module.exports = { registerRoomHandlers };
