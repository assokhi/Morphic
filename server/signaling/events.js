/**
 * Wire protocol — the exact Socket.IO event names spoken between client and
 * server. Mirrored in `client/src/constants/events.js`; the two files MUST be
 * changed together or signaling breaks silently.
 *
 * Naming: `<domain>:<verb>`. Client→server verbs are imperative (`room:join`),
 * server→client verbs are past tense (`room:joined`, `peer:left`).
 */

/** Events the server listens for. @readonly */
const INBOUND = Object.freeze({
  ROOM_JOIN: 'room:join',
  ROOM_LEAVE: 'room:leave',
  SIGNAL_OFFER: 'signal:offer',
  SIGNAL_ANSWER: 'signal:answer',
  SIGNAL_ICE_CANDIDATE: 'signal:ice-candidate',
  DISCONNECT: 'disconnect'
});

/** Events the server emits. @readonly */
const OUTBOUND = Object.freeze({
  ROOM_JOINED: 'room:joined',
  ROOM_FULL: 'room:full',
  PEER_JOINED: 'peer:joined',
  PEER_LEFT: 'peer:left',
  SIGNAL_OFFER: 'signal:offer',
  SIGNAL_ANSWER: 'signal:answer',
  SIGNAL_ICE_CANDIDATE: 'signal:ice-candidate'
});

module.exports = { INBOUND, OUTBOUND };
