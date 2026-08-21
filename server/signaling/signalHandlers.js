/**
 * WebRTC signaling relay — offer / answer / ICE candidate forwarding.
 *
 * The server is a dumb pipe here. It stamps the sender's id onto each frame and
 * forwards the opaque body to a single destination socket; it never parses SDP,
 * never sees media, and holds no per-negotiation state. That is precisely why
 * no media servers or cloud infrastructure are required for a call.
 *
 * @typedef {import('socket.io').Server} IoServer
 * @typedef {import('socket.io').Socket} Socket
 * @typedef {import('../rooms/roomManager').RoomManager} RoomManager
 */

const { logger } = require('../utils/logger');
const { INBOUND, OUTBOUND } = require('./events');
const { validateSdpRelay, validateIceRelay } = require('./validators');
const { allowSignalFrame } = require('./rateLimiter');

/**
 * Build a listener that validates a relay payload and forwards it to `to`.
 *
 * Both SDP and ICE relays follow the identical shape — validate, authorize,
 * re-address, forward — so they share one factory instead of three near-copies.
 *
 * @template T
 * @param {object} args
 * @param {IoServer} args.io
 * @param {Socket} args.socket
 * @param {RoomManager} args.roomManager Used to prove sender and target share a room.
 * @param {string} args.outboundEvent Event name emitted to the destination.
 * @param {(payload: unknown) => (T & { to: string })|null} args.validate
 * @returns {(payload: unknown) => void} Socket.IO listener.
 */
function createRelayHandler({ io, socket, roomManager, outboundEvent, validate }) {
  return (payload) => {
    const frame = validate(payload);
    if (!frame) return;

    // Synchronous on purpose — an await here could let an answer overtake its
    // own offer. See `rateLimiter.js`.
    if (!allowSignalFrame(socket.id)) {
      logger.warn(`Signal rate limit exceeded for ${socket.id}`);
      return;
    }

    const { to, ...body } = frame;

    // Authorization, not just validation: `to` is attacker-chosen. Without this
    // check any connected socket can push offers and ICE candidates at any
    // other socket on the server, including sockets in rooms it never joined.
    // A socket in no room has a null room, and null === null must NOT pass.
    const senderRoom = roomManager.getRoomBySocket(socket.id);
    if (senderRoom === null || senderRoom !== roomManager.getRoomBySocket(to)) {
      logger.warn(`Blocked cross-room ${outboundEvent} from ${socket.id} to ${to}`);
      return;
    }

    io.to(to).emit(outboundEvent, { from: socket.id, ...body });
  };
}

/**
 * Bind the three WebRTC relay listeners onto a connected socket.
 *
 * @param {{ io: IoServer, socket: Socket, roomManager: RoomManager }} ctx
 * @returns {void}
 */
function registerSignalHandlers({ io, socket, roomManager }) {
  const relays = [
    { inbound: INBOUND.SIGNAL_OFFER, outbound: OUTBOUND.SIGNAL_OFFER, validate: validateSdpRelay },
    { inbound: INBOUND.SIGNAL_ANSWER, outbound: OUTBOUND.SIGNAL_ANSWER, validate: validateSdpRelay },
    { inbound: INBOUND.SIGNAL_ICE_CANDIDATE, outbound: OUTBOUND.SIGNAL_ICE_CANDIDATE, validate: validateIceRelay }
  ];

  for (const { inbound, outbound, validate } of relays) {
    socket.on(inbound, createRelayHandler({ io, socket, roomManager, outboundEvent: outbound, validate }));
  }
}

module.exports = { registerSignalHandlers };
