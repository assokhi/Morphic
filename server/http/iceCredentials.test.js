/**
 * TURN credential minting tests.
 *
 * `config` snapshots process.env at module load, so these vars are set before
 * anything is required. `node --test` runs each test file in its own process,
 * so this cannot leak into the other suites.
 */

process.env.TURN_URLS = 'turn:turn.example.com:3478?transport=udp,turns:turn.example.com:5349?transport=tcp';
process.env.TURN_SECRET = 'test-shared-secret';
process.env.TURN_TTL_SECONDS = '3600';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

const { buildIceServers } = require('./iceCredentials');

test('TURN credentials', async (t) => {
  await t.test('username is <expiry>:<user> and password is its HMAC', () => {
    const before = Math.floor(Date.now() / 1000);
    const { iceServers, ttl } = buildIceServers('alice');
    const after = Math.floor(Date.now() / 1000);

    assert.equal(ttl, 3600);

    const turn = iceServers.find((s) => s.username !== undefined);
    assert.ok(turn, 'a TURN entry is present when a secret is configured');

    const [expiry, user] = turn.username.split(':');
    assert.equal(user, 'alice');
    assert.ok(
      Number(expiry) >= before + 3600 && Number(expiry) <= after + 3600,
      'expiry is now + ttl'
    );

    // coturn recomputes exactly this; if the two ever disagree, every relay
    // allocation fails authentication.
    const expected = crypto
      .createHmac('sha1', 'test-shared-secret')
      .update(turn.username)
      .digest('base64');
    assert.equal(turn.credential, expected);
  });

  await t.test('STUN is always offered alongside TURN', () => {
    const { iceServers } = buildIceServers();
    assert.ok(iceServers.some((s) => String(s.urls).includes('stun:')));
  });

  await t.test('colons in the user cannot split the username field', () => {
    const { iceServers } = buildIceServers('ev:il:user');
    const turn = iceServers.find((s) => s.username !== undefined);

    assert.equal(turn.username.split(':').length, 2, 'exactly one separator survives');
    assert.ok(turn.username.endsWith(':ev_il_user'));
  });

  await t.test('each mint is freshly signed for its own username', () => {
    const a = buildIceServers('alice').iceServers.find((s) => s.username);
    const b = buildIceServers('bob').iceServers.find((s) => s.username);

    assert.notEqual(a.username, b.username);
    assert.notEqual(a.credential, b.credential, 'credential is bound to the username');
  });
});
