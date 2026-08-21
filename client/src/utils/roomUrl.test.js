/**
 * Tests for room URL parsing/building.
 *
 * These are pure string functions, so they run under `node:test` with no DOM
 * and no test framework.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { parseRoomPath, buildRoomPath, ROOT_PATH } from './roomUrl.js';

test('parseRoomPath accepts a well-formed room URL', () => {
  assert.equal(parseRoomPath('/room/abc123'), 'abc123');
});

test('parseRoomPath decodes percent-encoded ids', () => {
  assert.equal(parseRoomPath('/room/team%20standup'), 'team standup');
  assert.equal(parseRoomPath('/room/a%2Fb'), 'a/b');
});

test('parseRoomPath rejects everything that is not exactly /room/<id>', () => {
  for (const pathname of [
    ROOT_PATH,        // app root
    '/room',          // no id
    '/room/',         // empty id
    '/room/a/b',      // extra segment
    '/rooms/abc',     // wrong segment
    '/Room/abc',      // wrong case
    '/abc',           // unrelated path
    '/room/abc/',     // trailing slash
    ''                // empty
  ]) {
    assert.equal(parseRoomPath(pathname), null, `expected null for "${pathname}"`);
  }
});

test('parseRoomPath survives malformed percent-encoding', () => {
  // decodeURIComponent throws URIError on these; the parser must not.
  assert.equal(parseRoomPath('/room/%'), null);
  assert.equal(parseRoomPath('/room/%E0%A4%A'), null);
});

test('parseRoomPath tolerates missing input', () => {
  assert.equal(parseRoomPath(undefined), null);
  assert.equal(parseRoomPath(null), null);
});

test('buildRoomPath encodes ids so they survive a round trip', () => {
  for (const roomId of ['abc123', 'team standup', 'a/b', 'a?b#c', 'ünïcode']) {
    assert.equal(parseRoomPath(buildRoomPath(roomId)), roomId, `round trip failed for "${roomId}"`);
  }
});

test('buildRoomPath produces a readable path for the common case', () => {
  assert.equal(buildRoomPath('abc123'), '/room/abc123');
});
