/**
 * Shared JSDoc type definitions for the signaling server.
 *
 * Runtime-free: this module exports nothing. Import the types with
 * `@typedef {import('../types').Participant} Participant` in other modules so
 * editors and `tsc --checkJs` can verify the contracts.
 */

/**
 * A participant's server-side metadata.
 * @typedef {object} Participant
 * @property {string} displayName Sanitized, length-capped display name.
 */

/**
 * A peer as advertised to other clients.
 * @typedef {object} PeerInfo
 * @property {string} socketId Socket.IO id, used as the peer's address.
 * @property {string} displayName Sanitized display name.
 */

/**
 * Payload of an inbound `room:join`.
 * @typedef {object} JoinRequest
 * @property {string} roomId
 * @property {string} displayName
 */

/**
 * A validated + sanitized join request.
 * @typedef {object} SanitizedJoinRequest
 * @property {string} roomId
 * @property {string} displayName
 */

/**
 * Payload of an inbound SDP relay (`signal:offer` / `signal:answer`).
 * @typedef {object} SdpRelayRequest
 * @property {string} to Destination socket id.
 * @property {RTCSessionDescriptionInit} sdp Opaque SDP — never inspected server-side.
 */

/**
 * Payload of an inbound ICE candidate relay.
 * @typedef {object} IceRelayRequest
 * @property {string} to Destination socket id.
 * @property {RTCIceCandidateInit} candidate Opaque candidate — never inspected server-side.
 */

module.exports = {};
