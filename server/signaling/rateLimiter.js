/**
 * Abuse limits for the signaling protocol.
 *
 * Two surfaces with genuinely different needs, so they use two mechanisms:
 *
 *   room:join   — keyed by IP, low volume, latency-tolerant, and the thing an
 *                 attacker would automate. Uses `rate-limiter-flexible`, whose
 *                 memory and Redis backends share one API: making this
 *                 multi-instance later (P1) is a backend swap, not a rewrite.
 *
 *   signal:*    — keyed by socket, high volume, and ORDER-SENSITIVE. An SDP
 *                 answer that overtakes its offer breaks negotiation, so this
 *                 path stays fully synchronous: no await, no microtask, no
 *                 chance of reordering. A fixed window is plenty here — the
 *                 goal is stopping a flood, not smoothing a burst.
 *
 * Both fail closed by dropping the frame. Neither disconnects the socket:
 * killing a real user's call is a worse outcome than ignoring one frame, and
 * a dropped ICE candidate is something ICE is designed to survive.
 */

const { RateLimiterMemory } = require('rate-limiter-flexible');

const { config } = require('../config');
const { logger } = require('../utils/logger');

/**
 * Join attempts per IP. Shared-NAT sites (offices, universities, campus wifi)
 * put many legitimate users behind one address, so this is deliberately
 * generous — room codes are 36^8 ≈ 2.8e12, far past brute force, which means
 * this limit exists to stop resource abuse rather than guessing.
 */
const joinLimiter = new RateLimiterMemory({
  points: config.rateLimit.joinPerMinutePerIp,
  duration: 60
});

/**
 * Fixed-window frame counters, keyed by socket id.
 * @type {Map<string, { count: number, resetAt: number }>}
 */
const signalWindows = new Map();

/**
 * Record one signalling frame and report whether it is within budget.
 *
 * Synchronous by design — see the module header.
 *
 * @param {string} socketId
 * @returns {boolean} `true` if the frame may be forwarded.
 */
function allowSignalFrame(socketId) {
  const { signalFramesPerWindow, signalWindowMs } = config.rateLimit;
  const now = Date.now();
  const window = signalWindows.get(socketId);

  if (!window || now >= window.resetAt) {
    signalWindows.set(socketId, { count: 1, resetAt: now + signalWindowMs });
    return true;
  }

  window.count += 1;
  return window.count <= signalFramesPerWindow;
}

/**
 * Check and record a join attempt.
 *
 * @param {string} address Remote address from the Socket.IO handshake.
 * @returns {Promise<boolean>} `true` if the join may proceed.
 */
async function allowJoin(address) {
  try {
    await joinLimiter.consume(address);
    return true;
  } catch {
    logger.warn(`Join rate limit exceeded for ${address}`);
    return false;
  }
}

/**
 * Release a socket's frame counter.
 *
 * Called on disconnect so the Map cannot grow without bound over a long
 * uptime — every connected socket owns exactly one entry.
 *
 * @param {string} socketId
 * @returns {void}
 */
function releaseSocket(socketId) {
  signalWindows.delete(socketId);
}

module.exports = { allowJoin, allowSignalFrame, releaseSocket };
