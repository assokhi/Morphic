/**
 * Ephemeral TURN credential minting (coturn `use-auth-secret` / REST API).
 *
 * coturn does not store users. It recomputes the expected password from a
 * shared secret on every allocation, so any number of TURN nodes work with no
 * database as long as they hold the same secret — and the secret never has to
 * leave the server.
 *
 * Wire format, fixed by coturn:
 *   username   = "<unix-expiry>:<user>"
 *   credential = base64(HMAC-SHA1(secret, username))
 */

const crypto = require('crypto');

const { config } = require('../config');

/**
 * Build the ICE server list for one client.
 *
 * Returns STUN-only when no TURN secret or URL is configured, so local and
 * LAN development keeps working without a relay rather than failing closed on
 * a server that was never meant to have one.
 *
 * @param {string} [user] Identity embedded in the username, for attribution in
 *   coturn's logs. Not a security control — it is not authenticated yet, which
 *   is what the auth work in P1 fixes.
 * @returns {{ ttl: number, iceServers: RTCIceServer[] }}
 */
function buildIceServers(user = 'anon') {
  const { stunUrls, turnUrls, turnSecret, turnTtlSeconds } = config.ice;

  /** @type {RTCIceServer[]} */
  const iceServers = stunUrls.map((urls) => ({ urls }));

  if (turnUrls.length === 0 || !turnSecret) {
    return { ttl: turnTtlSeconds, iceServers };
  }

  // Colons separate the coturn fields, so they cannot appear inside the user
  // part or the username parses into the wrong pieces.
  const safeUser = String(user).replace(/:/g, '_');
  const username = `${Math.floor(Date.now() / 1000) + turnTtlSeconds}:${safeUser}`;
  const credential = crypto.createHmac('sha1', turnSecret).update(username).digest('base64');

  iceServers.push({ urls: turnUrls, username, credential });

  return { ttl: turnTtlSeconds, iceServers };
}

module.exports = { buildIceServers };
