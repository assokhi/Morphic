/**
 * End-to-end signaling tests.
 *
 * Drives the real server over real Socket.IO connections — no mocks — because
 * the thing worth verifying is the wire protocol, not the internals. Uses the
 * `node:test` runner from the standard library, so there is no test framework
 * to install.
 *
 * Run with: npm test
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { io: ioClient } = require('socket.io-client');

const { createServer } = require('../index');
const { INBOUND, OUTBOUND } = require('./events');
const { config } = require('../config');

/**
 * Boot the real server on an ephemeral port.
 *
 * @returns {Promise<{ url: string, close: () => Promise<void> }>}
 */
function startTestServer() {
  const { server, io } = createServer();

  return new Promise((resolve) => {
    server.listen(0, () => {
      const { port } = server.address();
      resolve({
        url: `http://localhost:${port}`,
        close: () => new Promise((done) => io.close(() => server.close(done)))
      });
    });
  });
}

/**
 * Connect a client and wait until the handshake completes.
 *
 * @param {string} url
 * @returns {Promise<import('socket.io-client').Socket>}
 */
function connectClient(url) {
  const socket = ioClient(url, { transports: ['websocket'], forceNew: true });
  return new Promise((resolve) => socket.on('connect', () => resolve(socket)));
}

/**
 * Resolve with the next payload of `event`, rejecting if it never arrives.
 *
 * @param {import('socket.io-client').Socket} socket
 * @param {string} event
 * @param {number} [timeoutMs]
 * @returns {Promise<any>}
 */
function nextEvent(socket, event, timeoutMs = 2000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timed out waiting for "${event}"`)), timeoutMs);
    socket.once(event, (payload) => {
      clearTimeout(timer);
      resolve(payload);
    });
  });
}

/**
 * Join a room and return the resulting roster.
 *
 * @param {import('socket.io-client').Socket} socket
 * @param {string} roomId
 * @param {string} displayName
 * @returns {Promise<any>}
 */
function joinRoom(socket, roomId, displayName) {
  const joined = nextEvent(socket, OUTBOUND.ROOM_JOINED);
  socket.emit(INBOUND.ROOM_JOIN, { roomId, displayName });
  return joined;
}

test('signaling server', async (t) => {
  const server = await startTestServer();
  /** @type {import('socket.io-client').Socket[]} */
  const openSockets = [];

  /** @param {string} url */
  const track = async (url) => {
    const socket = await connectClient(url);
    openSockets.push(socket);
    return socket;
  };

  t.after(async () => {
    for (const socket of openSockets) socket.disconnect();
    await server.close();
  });

  await t.test('first joiner receives an empty roster', async () => {
    const alice = await track(server.url);
    const { roomId, peers } = await joinRoom(alice, 'room-empty', 'Alice');

    assert.equal(roomId, 'room-empty');
    assert.deepEqual(peers, [], 'first joiner has nobody to offer to');
  });

  await t.test('second joiner receives the first peer, who is notified', async () => {
    const alice = await track(server.url);
    await joinRoom(alice, 'room-pair', 'Alice');

    const bob = await track(server.url);
    const aliceSeesBob = nextEvent(alice, OUTBOUND.PEER_JOINED);
    const { peers } = await joinRoom(bob, 'room-pair', 'Bob');

    assert.equal(peers.length, 1);
    assert.equal(peers[0].socketId, alice.id);
    assert.equal(peers[0].displayName, 'Alice');

    const notice = await aliceSeesBob;
    assert.equal(notice.socketId, bob.id);
    assert.equal(notice.displayName, 'Bob');
  });

  await t.test('offer, answer and ICE relay to the addressed peer only', async () => {
    const alice = await track(server.url);
    await joinRoom(alice, 'room-relay', 'Alice');
    const bob = await track(server.url);
    await joinRoom(bob, 'room-relay', 'Bob');

    // Offer: Bob -> Alice
    const offerAtAlice = nextEvent(alice, OUTBOUND.SIGNAL_OFFER);
    bob.emit(INBOUND.SIGNAL_OFFER, { to: alice.id, sdp: { type: 'offer', sdp: 'v=0-fake' } });
    const offer = await offerAtAlice;
    assert.equal(offer.from, bob.id, 'server stamps the true sender id');
    assert.deepEqual(offer.sdp, { type: 'offer', sdp: 'v=0-fake' }, 'SDP is forwarded verbatim');

    // Answer: Alice -> Bob
    const answerAtBob = nextEvent(bob, OUTBOUND.SIGNAL_ANSWER);
    alice.emit(INBOUND.SIGNAL_ANSWER, { to: bob.id, sdp: { type: 'answer', sdp: 'v=0-fake-answer' } });
    const answer = await answerAtBob;
    assert.equal(answer.from, alice.id);

    // ICE: Bob -> Alice
    const iceAtAlice = nextEvent(alice, OUTBOUND.SIGNAL_ICE_CANDIDATE);
    bob.emit(INBOUND.SIGNAL_ICE_CANDIDATE, { to: alice.id, candidate: { candidate: 'candidate:fake' } });
    const ice = await iceAtAlice;
    assert.equal(ice.from, bob.id);
    assert.deepEqual(ice.candidate, { candidate: 'candidate:fake' });
  });

  await t.test('malformed frames are dropped, not relayed', async () => {
    const alice = await track(server.url);
    await joinRoom(alice, 'room-invalid', 'Alice');
    const bob = await track(server.url);
    await joinRoom(bob, 'room-invalid', 'Bob');

    bob.emit(INBOUND.SIGNAL_OFFER, { to: alice.id });          // no sdp
    bob.emit(INBOUND.SIGNAL_OFFER, { sdp: { type: 'offer' } }); // no destination
    bob.emit(INBOUND.SIGNAL_ICE_CANDIDATE, { to: alice.id });   // no candidate

    await assert.rejects(
      () => nextEvent(alice, OUTBOUND.SIGNAL_OFFER, 300),
      /Timed out/,
      'invalid frames must never reach a peer'
    );
  });

  await t.test('a join without a room id is ignored', async () => {
    const alice = await track(server.url);
    alice.emit(INBOUND.ROOM_JOIN, { displayName: 'Nameless' });

    await assert.rejects(() => nextEvent(alice, OUTBOUND.ROOM_JOINED, 300), /Timed out/);
  });

  await t.test('display names are defaulted and length-capped', async () => {
    const alice = await track(server.url);
    await joinRoom(alice, 'room-names', '');

    const bob = await track(server.url);
    const { peers } = await joinRoom(bob, 'room-names', 'x'.repeat(200));

    assert.equal(peers[0].displayName, config.room.defaultDisplayName, 'empty name falls back');

    const aliceSeesCarol = nextEvent(alice, OUTBOUND.PEER_JOINED);
    const carol = await track(server.url);
    await joinRoom(carol, 'room-names', 'y'.repeat(200));
    const notice = await aliceSeesCarol;
    assert.equal(notice.displayName.length, config.room.maxDisplayNameLength, 'long name is truncated');
  });

  await t.test('the room rejects joiners past the mesh limit', async () => {
    const roomId = 'room-full';
    for (let i = 0; i < config.room.maxSize; i += 1) {
      const socket = await track(server.url);
      await joinRoom(socket, roomId, `User${i}`);
    }

    const overflow = await track(server.url);
    const rejected = nextEvent(overflow, OUTBOUND.ROOM_FULL);
    overflow.emit(INBOUND.ROOM_JOIN, { roomId, displayName: 'TooMany' });

    assert.equal((await rejected).roomId, roomId);
  });

  await t.test('disconnecting notifies the remaining peers', async () => {
    const alice = await track(server.url);
    await joinRoom(alice, 'room-leave', 'Alice');
    const bob = await track(server.url);
    await joinRoom(bob, 'room-leave', 'Bob');

    const aliceSeesDeparture = nextEvent(alice, OUTBOUND.PEER_LEFT);
    const bobId = bob.id;
    bob.disconnect();

    assert.equal((await aliceSeesDeparture).socketId, bobId);
  });

  await t.test('an explicit room:leave frees the slot', async () => {
    const roomId = 'room-leave-explicit';
    const alice = await track(server.url);
    await joinRoom(alice, roomId, 'Alice');
    const bob = await track(server.url);
    await joinRoom(bob, roomId, 'Bob');

    const aliceSeesDeparture = nextEvent(alice, OUTBOUND.PEER_LEFT);
    bob.emit(INBOUND.ROOM_LEAVE);
    await aliceSeesDeparture;

    // Bob's slot is genuinely free: a new joiner now sees only Alice.
    const carol = await track(server.url);
    const { peers } = await joinRoom(carol, roomId, 'Carol');
    assert.deepEqual(peers.map((p) => p.socketId), [alice.id]);
  });

  await t.test('/healthz reports live room stats', async () => {
    const alice = await track(server.url);
    await joinRoom(alice, 'room-health', 'Alice');

    const health = await (await fetch(`${server.url}/healthz`)).json();

    assert.equal(health.status, 'ok');
    assert.ok(health.rooms >= 1, 'at least the room just joined is counted');
    assert.ok(health.participants >= 1);
  });

  await t.test('/api/ice serves ICE servers and never caches them', async () => {
    const res = await fetch(`${server.url}/api/ice`);
    const body = await res.json();

    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'no-store', 'credentials must not be cached');
    assert.ok(Array.isArray(body.iceServers) && body.iceServers.length > 0);
    assert.ok(body.iceServers.some((s) => String(s.urls).includes('stun:')), 'STUN is always offered');

    // With no TURN_SECRET configured this must degrade to STUN-only rather
    // than emitting an entry with an empty credential.
    for (const entry of body.iceServers) {
      if (entry.username !== undefined) {
        assert.ok(entry.credential, 'a TURN entry must carry a real credential');
      }
    }
  });

  // ─── Security regressions ─────────────────────────────────────────────

  await t.test('a peer in another room cannot be signalled', async () => {
    const alice = await track(server.url);
    await joinRoom(alice, 'room-tenant-a', 'Alice');
    const mallory = await track(server.url);
    await joinRoom(mallory, 'room-tenant-b', 'Mallory');

    // Mallory knows Alice's socket id but shares no room with her.
    mallory.emit(INBOUND.SIGNAL_OFFER, { to: alice.id, sdp: { type: 'offer', sdp: 'v=0-hostile' } });
    mallory.emit(INBOUND.SIGNAL_ICE_CANDIDATE, { to: alice.id, candidate: { candidate: 'candidate:hostile' } });

    await assert.rejects(
      () => nextEvent(alice, OUTBOUND.SIGNAL_OFFER, 300),
      /Timed out/,
      'cross-room signalling must never reach a peer'
    );
  });

  await t.test('a socket in no room cannot signal anyone', async () => {
    const alice = await track(server.url);
    await joinRoom(alice, 'room-lurker', 'Alice');
    const lurker = await track(server.url); // connects, never joins

    lurker.emit(INBOUND.SIGNAL_OFFER, { to: alice.id, sdp: { type: 'offer', sdp: 'v=0-lurk' } });

    await assert.rejects(
      () => nextEvent(alice, OUTBOUND.SIGNAL_OFFER, 300),
      /Timed out/,
      'a roomless sender shares "no room" with nobody'
    );
  });

  await t.test('room ids are case-folded to one room', async () => {
    const alice = await track(server.url);
    const aliceJoin = await joinRoom(alice, 'Room-Case', 'Alice');
    assert.equal(aliceJoin.roomId, 'room-case', 'server echoes the folded id');

    const bob = await track(server.url);
    const bobJoin = await joinRoom(bob, 'rOOm-CASE', 'Bob');

    assert.deepEqual(
      bobJoin.peers.map((p) => p.socketId),
      [alice.id],
      'differing case must resolve to the same room, not two look-alike rooms'
    );
  });

  await t.test('malformed room ids are rejected, not truncated', async () => {
    const rejected = [
      'ab',                              // shorter than minRoomIdLength
      'room id',                         // whitespace
      '../etc/passwd',                   // path traversal
      'room!',                           // punctuation
      'r'.repeat(config.room.maxRoomIdLength + 1) // over-long: must reject, not slice
    ];

    for (const roomId of rejected) {
      const socket = await track(server.url);
      socket.emit(INBOUND.ROOM_JOIN, { roomId, displayName: 'Probe' });

      await assert.rejects(
        () => nextEvent(socket, OUTBOUND.ROOM_JOINED, 300),
        /Timed out/,
        `"${roomId}" must not be admitted`
      );
    }
  });
});
