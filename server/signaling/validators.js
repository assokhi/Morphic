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
 * Room ids are matched against this, never truncated into it.
 *
 * Truncating an over-long id silently maps two different codes onto the same
 * room, and accepting arbitrary text lets `../`, control characters and unicode
 * homoglyphs through — all of which matter as soon as the id is used as a Redis
 * key component or a database lookup.
 */
const ROOM_ID_PATTERN = new RegExp(
  `^[a-z0-9-]{${config.room.minRoomIdLength},${config.room.maxRoomIdLength}}$`
);

/**
 * Validate and sanitize a `room:join` payload.
 *
 * Room ids are case-folded before matching, so `MyRoom` and `myroom` are the
 * same room rather than two rooms that look identical in the UI. The folded
 * value is what the server echoes back, keeping every client's copy identical.
 *
 * @param {Partial<JoinRequest>|undefined} payload
 * @returns {SanitizedJoinRequest|null} Sanitized request, or `null` if unusable.
 */
function sanitizeJoinRequest(payload) {
  if (!isNonEmptyString(payload?.roomId)) return null;

  const roomId = payload.roomId.trim().toLowerCase();
  if (!ROOM_ID_PATTERN.test(roomId)) return null;

  const { maxDisplayNameLength, defaultDisplayName } = config.room;

  return {
    roomId,
    // Display names are cosmetic and never used as a key, so an over-long one is
    // clamped rather than rejected — a bad name must not block a join.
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
