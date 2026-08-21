/**
 * Client configuration — every tunable value in one place.
 *
 * Nothing outside this module reads `import.meta.env`. Vite inlines `VITE_*`
 * vars at build time, so these are *build-time* settings: rebuild the client
 * after changing them.
 *
 * WARNING: anything here ships to the browser in plaintext. TURN credentials
 * belong to short-lived, per-session tokens minted by a backend endpoint — never
 * long-lived static secrets.
 */

/** @param {string|undefined} raw @param {string[]} fallback @returns {string[]} */
function parseList(raw, fallback) {
  if (!raw) return fallback;
  const items = raw.split(',').map((s) => s.trim()).filter(Boolean);
  return items.length > 0 ? items : fallback;
}

/** Public STUN servers used to discover the client's server-reflexive address. */
const DEFAULT_STUN_URLS = ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'];

/**
 * STUN-only fallback, used until `GET /api/ice` answers and if it ever fails.
 *
 * STUN alone connects ~80-90% of networks directly. The rest — symmetric NAT,
 * restrictive corporate firewalls — need a TURN relay, and TURN credentials are
 * fetched at runtime rather than compiled in: see `core/webrtc/iceServers.js`.
 * There are deliberately no `VITE_TURN_*` vars here. Vite inlines every `VITE_*`
 * value into the bundle in plaintext, so a TURN secret placed here ships to
 * every visitor and hands out a free relay on your bandwidth bill.
 *
 * @returns {RTCIceServer[]}
 */
function buildFallbackIceServers() {
  const stunUrls = parseList(import.meta.env.VITE_STUN_URLS, DEFAULT_STUN_URLS);
  return stunUrls.map((urls) => ({ urls }));
}

export const config = Object.freeze({
  signaling: {
    /** Signaling server origin. Empty means "same origin as the page". */
    serverUrl: import.meta.env.VITE_SIGNALING_URL ?? '',
    /** Socket.IO transports, WebSocket first with a long-poll fallback. */
    transports: ['websocket', 'polling']
  },

  webrtc: {
    /**
     * Used until the runtime fetch resolves, and whenever it fails.
     * @type {RTCIceServer[]}
     */
    fallbackIceServers: buildFallbackIceServers(),
    /** Endpoint minting short-lived TURN credentials. Same origin by default. */
    iceEndpoint: '/api/ice',
    /** Label of the DataChannel carrying chat, emoji and screen-share notices. */
    dataChannelLabel: 'sLimeData'
  },

  media: {
    /** @type {MediaStreamConstraints} Constraints for the local camera/mic. */
    defaultConstraints: { video: true, audio: true },
    /** @type {DisplayMediaStreamOptions} Constraints for screen capture. */
    screenShareConstraints: { video: { cursor: 'always' }, audio: false }
  },

  ui: {
    /** How long a floating emoji reaction stays mounted, in ms. */
    emojiLifetimeMs: 3000,
    /** How long the "room is full" banner stays visible, in ms. */
    roomFullNoticeMs: 4000,
    /** Fallback display name when the user supplies none. */
    defaultDisplayName: 'Anonymous'
  }
});
