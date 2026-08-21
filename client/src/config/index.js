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
 * Build the ICE server list.
 *
 * STUN alone lets peers connect directly in ~80-90% of networks. The remainder
 * (symmetric NAT, restrictive corporate firewalls) require a TURN relay, which
 * is only added when `VITE_TURN_URLS` is configured.
 *
 * @returns {RTCIceServer[]}
 */
function buildIceServers() {
  const stunUrls = parseList(import.meta.env.VITE_STUN_URLS, DEFAULT_STUN_URLS);
  /** @type {RTCIceServer[]} */
  const servers = stunUrls.map((urls) => ({ urls }));

  const turnUrls = parseList(import.meta.env.VITE_TURN_URLS, []);
  if (turnUrls.length > 0) {
    servers.push({
      urls: turnUrls,
      username: import.meta.env.VITE_TURN_USERNAME ?? '',
      credential: import.meta.env.VITE_TURN_CREDENTIAL ?? ''
    });
  }

  return servers;
}

export const config = Object.freeze({
  signaling: {
    /** Signaling server origin. Empty means "same origin as the page". */
    serverUrl: import.meta.env.VITE_SIGNALING_URL ?? '',
    /** Socket.IO transports, WebSocket first with a long-poll fallback. */
    transports: ['websocket', 'polling']
  },

  webrtc: {
    /** @type {RTCIceServer[]} */
    iceServers: buildIceServers(),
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
