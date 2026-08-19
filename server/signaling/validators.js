/**
 * Trust boundary for the signaling protocol.
 *
 * Every socket payload is attacker-controlled. These helpers are the only place
 * inbound data is checked, and they return `null` rather than throwing so
 * handlers can drop bad frames without tearing down the connection.
 *
 * @typedef {import('../types').JoinRequest} JoinRequest
 * @typedef {import('../types').SanitizedJoinRequest} SanitizedJoinRequest
 * @typedef {import('../types').SdpRelayRequest} SdpRelayRequest
 * @typedef {import('../types').IceRelayRequest} IceRelayRequest
 */

const { config } = require('../config');

/**
 * @param {unknown} value
 * @returns {boolean} Whether the value is a usable, non-empty string.
 */
function isNonEmptyString(value) {
  return typeof value === 'string' && value.length > 0;
}

/**
 * Validate and sanitize a `room:join` payload.
 *
 * @param {Partial<JoinRequest>|undefined} payload
 * @returns {SanitizedJoinRequest|null} Sanitized request, or `null` if unusable.
 */
function sanitizeJoinRequest(payload) {
  const roomId = payload?.roomId;
  if (!isNonEmptyString(roomId)) return null;

  const { maxRoomIdLength, maxDisplayNameLength, defaultDisplayName } = config.room;

  return {
    roomId: roomId.slice(0, maxRoomIdLength),
    displayName: String(payload?.displayName || defaultDisplayName).slice(0, maxDisplayNameLength)
  };
}

/**
 * Validate an SDP relay payload.
 *
 * The SDP body itself is opaque to the server — it is forwarded verbatim and
 * never parsed, which is what keeps the server out of the media path.
 *
 * @param {Partial<SdpRelayRequest>|undefined} payload
 * @returns {SdpRelayRequest|null}
 */
function validateSdpRelay(payload) {
  if (!isNonEmptyString(payload?.to) || !payload?.sdp) return null;
  return { to: payload.to, sdp: payload.sdp };
}

/**
 * Validate an ICE candidate relay payload. Also opaque to the server.
 *
 * @param {Partial<IceRelayRequest>|undefined} payload
 * @returns {IceRelayRequest|null}
 */
function validateIceRelay(payload) {
  if (!isNonEmptyString(payload?.to) || !payload?.candidate) return null;
  return { to: payload.to, candidate: payload.candidate };
}

module.exports = { sanitizeJoinRequest, validateSdpRelay, validateIceRelay };
