/**
 * Runtime ICE server resolution.
 *
 * TURN credentials are minted per session by the server and expire in hours, so
 * they cannot be compiled into the bundle — anything Vite inlines is public.
 * This module fetches them once, caches them for the session, and hands the
 * result to every RTCPeerConnection.
 *
 * Failure is never fatal: a peer connection with STUN-only servers still works
 * for the ~80-90% of networks that do not need a relay, so a dead endpoint
 * degrades the call rather than preventing it.
 */

import { config } from '../../config';

/** @type {RTCIceServer[]|null} Resolved servers, once the fetch has succeeded. */
let cached = null;

/** @type {Promise<RTCIceServer[]>|null} In-flight request, shared by all callers. */
let inFlight = null;

/**
 * Fetch ICE servers, reusing an in-flight or completed request.
 *
 * Safe to call repeatedly and concurrently — React StrictMode double-mounts and
 * several peers negotiating at once must not produce several requests, since
 * each response mints a fresh credential.
 *
 * @returns {Promise<RTCIceServer[]>} Never rejects.
 */
export function ensureIceServers() {
  if (cached) return Promise.resolve(cached);
  if (inFlight) return inFlight;

  inFlight = fetch(config.webrtc.iceEndpoint, { cache: 'no-store' })
    .then((res) => {
      if (!res.ok) throw new Error(`ICE endpoint returned ${res.status}`);
      return res.json();
    })
    .then((body) => {
      if (!Array.isArray(body?.iceServers) || body.iceServers.length === 0) {
        throw new Error('ICE endpoint returned no servers');
      }
      cached = body.iceServers;
      return cached;
    })
    .catch((err) => {
      // Warn rather than throw: STUN-only is a degraded call, not a failed one.
      console.warn('[iceServers] falling back to STUN only:', err.message);
      return config.webrtc.fallbackIceServers;
    })
    .finally(() => {
      inFlight = null;
    });

  return inFlight;
}

/**
 * The servers resolved so far, without waiting.
 *
 * @returns {RTCIceServer[]} Cached servers, or the STUN-only fallback.
 */
export function getIceServers() {
  return cached ?? config.webrtc.fallbackIceServers;
}

/** Drop the cache so the next call re-fetches. Intended for tests. @returns {void} */
export function resetIceServers() {
  cached = null;
  inFlight = null;
}
