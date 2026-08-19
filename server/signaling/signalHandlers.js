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
 */

const { INBOUND, OUTBOUND } = require('./events');
const { validateSdpRelay, validateIceRelay } = require('./validators');

/**
 * Build a listener that validates a relay payload and forwards it to `to`.
 *
 * Both SDP and ICE relays follow the identical shape — validate, re-address,
 * forward — so they share one factory instead of three near-copies.
 *
 * @template T
 * @param {object} args
 * @param {IoServer} args.io
 * @param {Socket} args.socket
 * @param {string} args.outboundEvent Event name emitted to the destination.
 * @param {(payload: unknown) => (T & { to: string })|null} args.validate
 * @returns {(payload: unknown) => void} Socket.IO listener.
 */
function createRelayHandler({ io, socket, outboundEvent, validate }) {
  return (payload) => {
    const frame = validate(payload);
    if (!frame) return;

    const { to, ...body } = frame;
    io.to(to).emit(outboundEvent, { from: socket.id, ...body });
  };
}

/**
 * Bind the three WebRTC relay listeners onto a connected socket.
 *
 * @param {{ io: IoServer, socket: Socket }} ctx
 * @returns {void}
 */
function registerSignalHandlers({ io, socket }) {
  const relays = [
    { inbound: INBOUND.SIGNAL_OFFER, outbound: OUTBOUND.SIGNAL_OFFER, validate: validateSdpRelay },
    { inbound: INBOUND.SIGNAL_ANSWER, outbound: OUTBOUND.SIGNAL_ANSWER, validate: validateSdpRelay },
    { inbound: INBOUND.SIGNAL_ICE_CANDIDATE, outbound: OUTBOUND.SIGNAL_ICE_CANDIDATE, validate: validateIceRelay }
  ];

  for (const { inbound, outbound, validate } of relays) {
    socket.on(inbound, createRelayHandler({ io, socket, outboundEvent: outbound, validate }));
  }
}

module.exports = { registerSignalHandlers };
