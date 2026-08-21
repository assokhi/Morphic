/**
 * Server configuration — the single source of truth for every tunable value.
 *
 * Nothing outside this module reads `process.env`. To add a setting: give it a
 * default here, document the env var in `.env.example`, and import it.
 */

const path = require('path');

/** Parse an env var as an integer, falling back when unset/invalid. */
function envInt(name, fallback) {
  const parsed = Number.parseInt(process.env[name] ?? '', 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

/**
 * Read `--port <n>` (or `--port=<n>`) from the command line.
 *
 * A CLI flag outranks `PORT` so a launcher that sets `PORT` for a *different*
 * process in the same script cannot steal this server's port. That is exactly
 * what happens in `npm run dev`, where the tooling sets `PORT` for the Vite
 * dev server while the signaling server needs its own fixed port.
 *
 * @returns {number|null} The requested port, or `null` if the flag is absent.
 */
function cliPort() {
  const args = process.argv.slice(2);
  const index = args.indexOf('--port');
  const raw = index !== -1
    ? args[index + 1]
    : args.find((arg) => arg.startsWith('--port='))?.split('=')[1];

  const parsed = Number.parseInt(raw ?? '', 10);
  return Number.isFinite(parsed) ? parsed : null;
}

/** Parse a comma-separated env var into a trimmed, non-empty string array. */
function envList(name, fallback) {
  const raw = process.env[name];
  if (!raw) return fallback;
  const items = raw.split(',').map((s) => s.trim()).filter(Boolean);
  return items.length > 0 ? items : fallback;
}

/**
 * CORS origin allowlist for Socket.IO.
 *
 * Defaults to the local dev origins only. `*` is deliberately NOT the default:
 * it lets any page on the internet open a socket against this server, and it
 * becomes unusable the moment credentials are attached. Set CORS_ORIGINS to a
 * comma-separated allowlist for every other environment; `*` remains available
 * as an explicit opt-in for throwaway LAN testing.
 */
const corsOrigins = envList('CORS_ORIGINS', [
  'http://localhost:5173',
  'http://localhost:3000'
]);

/** @typedef {typeof config} ServerConfig */
const config = {
  /** HTTP port the signaling server listens on. Precedence: --port > PORT > 3000. */
  port: cliPort() ?? envInt('PORT', 3000),

  /** Absolute path to the built client bundle served as static files. */
  clientDistPath: path.join(__dirname, '..', '..', 'client', 'dist'),

  /** Socket.IO server options, passed verbatim to `new Server()`. */
  socketIo: {
    cors: { origin: corsOrigins.length === 1 && corsOrigins[0] === '*' ? '*' : corsOrigins }
  },

  room: {
    /**
     * Max participants per room. Mesh topology means each peer maintains
     * (N-1) connections, so upload bandwidth scales linearly — 4 is the
     * practical ceiling before an SFU is required.
     */
    maxSize: envInt('MAX_ROOM_SIZE', 4),
    /**
     * Room id length bounds. Ids outside this range are *rejected*, not
     * truncated — see `signaling/validators.js`. The floor keeps codes from
     * being trivially enumerable; the client generates 8 characters.
     */
    minRoomIdLength: envInt('MIN_ROOM_ID_LENGTH', 4),
    maxRoomIdLength: envInt('MAX_ROOM_ID_LENGTH', 50),
    /** Display names longer than this are truncated. */
    maxDisplayNameLength: envInt('MAX_DISPLAY_NAME_LENGTH', 30),
    /** Display name used when a client sends none. */
    defaultDisplayName: 'Anonymous'
  },

  /**
   * ICE configuration served to clients at runtime by `GET /api/ice`.
   *
   * TURN_SECRET never leaves this process. It is the long-lived shared secret
   * coturn uses to recompute credentials (`use-auth-secret`), so putting it in
   * the client bundle would hand anyone a free relay — which is exactly what
   * the old build-time `VITE_TURN_*` vars did.
   */
  ice: {
    stunUrls: envList('STUN_URLS', [
      'stun:stun.l.google.com:19302',
      'stun:stun1.l.google.com:19302'
    ]),
    /** Empty until a TURN server exists; clients then run STUN-only. */
    turnUrls: envList('TURN_URLS', []),
    turnSecret: process.env.TURN_SECRET || '',
    /** Credential lifetime. Must outlive a long call, hence hours not minutes. */
    turnTtlSeconds: envInt('TURN_TTL_SECONDS', 12 * 3600)
  },

  /**
   * Abuse limits. Every socket payload is attacker-controlled and free to send,
   * so both surfaces are metered — see `signaling/rateLimiter.js`.
   */
  rateLimit: {
    /**
     * Join attempts per IP per minute.
     *
     * Deliberately generous. A whole office behind one NAT starting standups at
     * 09:00 is normal traffic, and room codes are 36^8 ≈ 2.8e12 so this is not
     * the control that stops guessing — it stops automated resource abuse,
     * which arrives at thousands per minute, not dozens.
     */
    joinPerMinutePerIp: envInt('RATE_LIMIT_JOIN_PER_MIN', 120),
    /**
     * Signalling frames per socket per window. Trickle ICE is legitimately
     * bursty at join — three peers on a multi-homed host can emit ~70 frames
     * in a couple of seconds — so the budget sits well above real traffic.
     */
    signalFramesPerWindow: envInt('RATE_LIMIT_SIGNAL_FRAMES', 200),
    signalWindowMs: envInt('RATE_LIMIT_SIGNAL_WINDOW_MS', 10_000)
  },

  /** Log verbosity: 'debug' | 'info' | 'warn' | 'error' | 'silent'. */
  logLevel: process.env.LOG_LEVEL || 'info'
};

module.exports = { config };
