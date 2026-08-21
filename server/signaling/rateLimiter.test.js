/**
 * Rate limiter unit tests.
 *
 * Drives the limiter functions directly rather than over sockets: the budgets
 * are in the hundreds, and opening hundreds of real connections to prove a
 * counter counts would be slow for no extra confidence. Synthetic keys keep
 * these tests out of the loopback bucket the protocol tests share.
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const { allowJoin, allowSignalFrame, releaseSocket } = require('./rateLimiter');
const { config } = require('../config');

test('signal frame limiter', async (t) => {
  await t.test('permits the whole budget, then blocks', () => {
    const socketId = 'socket-budget';
    const budget = config.rateLimit.signalFramesPerWindow;

    for (let i = 0; i < budget; i += 1) {
      assert.equal(allowSignalFrame(socketId), true, `frame ${i + 1} of ${budget} must pass`);
    }

    assert.equal(allowSignalFrame(socketId), false, 'the frame past the budget is dropped');
    releaseSocket(socketId);
  });

  await t.test('counts each socket separately', () => {
    const budget = config.rateLimit.signalFramesPerWindow;
    for (let i = 0; i < budget + 5; i += 1) allowSignalFrame('socket-noisy');

    assert.equal(allowSignalFrame('socket-noisy'), false, 'the flooding socket is blocked');
    assert.equal(allowSignalFrame('socket-quiet'), true, 'a different socket is unaffected');

    releaseSocket('socket-noisy');
    releaseSocket('socket-quiet');
  });

  await t.test('releaseSocket clears the counter', () => {
    const socketId = 'socket-released';
    for (let i = 0; i < config.rateLimit.signalFramesPerWindow + 1; i += 1) allowSignalFrame(socketId);
    assert.equal(allowSignalFrame(socketId), false, 'blocked before release');

    releaseSocket(socketId);

    assert.equal(allowSignalFrame(socketId), true, 'a reconnecting socket starts clean');
    releaseSocket(socketId);
  });
});

test('join limiter', async (t) => {
  await t.test('permits the whole budget, then blocks', async () => {
    const address = '203.0.113.10'; // TEST-NET-3, never a real client
    const budget = config.rateLimit.joinPerMinutePerIp;

    for (let i = 0; i < budget; i += 1) {
      assert.equal(await allowJoin(address), true, `join ${i + 1} of ${budget} must pass`);
    }

    assert.equal(await allowJoin(address), false, 'the join past the budget is refused');
  });

  await t.test('buckets are per address', async () => {
    const flooder = '203.0.113.20';
    for (let i = 0; i < config.rateLimit.joinPerMinutePerIp + 1; i += 1) await allowJoin(flooder);

    assert.equal(await allowJoin(flooder), false, 'the flooding address is blocked');
    assert.equal(await allowJoin('203.0.113.21'), true, 'a different address is unaffected');
  });
});
