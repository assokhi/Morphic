/**
 * Room URL parsing and building.
 *
 * Pure string functions with no React and no browser globals, so they are
 * trivially testable and can be reasoned about independently of the signaling
 * and WebRTC layers.
 *
 * The only recognised room URL shape is exactly `/room/<roomId>`.
 */

/** Path the app returns to when no room is active. */
export const ROOT_PATH = '/';

/** The single path segment that marks a room URL. */
const ROOM_SEGMENT = 'room';

/**
 * Extract a room id from a pathname.
 *
 * Strict by design — anything that is not exactly two segments beginning with
 * `room` is rejected, so `/`, `/room`, `/room/`, `/room/a/b`, `/rooms/a` and
 * `/Room/a` all yield `null` rather than a bogus room id.
 *
 * @param {string} pathname Typically `window.location.pathname`.
 * @returns {string|null} The decoded room id, or `null` if this is not a room URL.
 */
export function parseRoomPath(pathname) {
  // "/room/abc" splits to ['', 'room', 'abc'] — exactly three parts.
  const segments = String(pathname ?? '').split('/');
  if (segments.length !== 3) return null;

  const [leading, segment, encodedRoomId] = segments;
  if (leading !== '' || segment !== ROOM_SEGMENT || !encodedRoomId) return null;

  try {
    // Malformed percent-encoding (e.g. "/room/%") throws URIError.
    const roomId = decodeURIComponent(encodedRoomId);
    return roomId.length > 0 ? roomId : null;
  } catch {
    return null;
  }
}

/**
 * Build the canonical URL path for a room.
 *
 * @param {string} roomId Raw room id; encoded so ids with `/`, `?` or `#` survive.
 * @returns {string} e.g. `/room/abc123`
 */
export function buildRoomPath(roomId) {
  return `/${ROOM_SEGMENT}/${encodeURIComponent(roomId)}`;
}
