/**
 * useRoomUrl — keeps the browser URL and the meeting state in sync.
 *
 * Strictly a URL layer: it never talks to Socket.IO or WebRTC, and it never
 * joins a room itself. It reports the room id found in the initial URL and
 * calls back into the caller's existing join/leave functions, so there is
 * exactly one room-joining implementation in the app.
 *
 * Two directions, deliberately kept separate:
 *
 *   state -> URL   joining pushes `/room/<id>`; leaving pushes `/`
 *   URL -> state   Back/Forward calls onEnterRoom / onExitRoom
 *
 * Both go through `pushPath`, which no-ops when the URL already matches. That
 * single guard is what stops the two directions from driving each other in a
 * loop and prevents duplicate history entries.
 */

import { useState, useEffect, useRef } from 'react';
import { ROOT_PATH, parseRoomPath, buildRoomPath } from '../utils/roomUrl';

/**
 * Push a path only when it differs from the current one.
 *
 * @param {string} path
 * @returns {void}
 */
function pushPath(path) {
  if (window.location.pathname === path) return;
  window.history.pushState(null, '', path);
}

/**
 * @param {object} args
 * @param {boolean} args.inMeeting Whether a room is currently joined.
 * @param {string} args.roomId Id of the joined room ('' when not in a meeting).
 * @param {(roomId: string) => void} args.onEnterRoom Existing join function.
 * @param {() => void} args.onExitRoom Existing leave function.
 * @returns {string|null} Room id from the URL at load time, for prefilling the
 *   join form. Never auto-joins — see the note on duplicate joins below.
 */
export function useRoomUrl({ inMeeting, roomId, onEnterRoom, onExitRoom }) {
  // Read once, at mount. A lazy initialiser is pure, so StrictMode invoking it
  // twice in development is harmless, and no join is triggered from it.
  const [initialRoomId] = useState(() => parseRoomPath(window.location.pathname));

  // The popstate listener is registered once but must see current values.
  // A ref refreshed each render avoids re-subscribing on every state change.
  const latestRef = useRef(null);
  latestRef.current = { inMeeting, roomId, onEnterRoom, onExitRoom };

  // True once a room URL has been pushed. Without this, the very first run of
  // the sync effect would rewrite a deep-linked `/room/<id>` to `/` before the
  // user ever got to join it.
  const hasPushedRoomUrl = useRef(false);

  // ── state -> URL ──
  useEffect(() => {
    if (inMeeting && roomId) {
      pushPath(buildRoomPath(roomId));
      hasPushedRoomUrl.current = true;
      return;
    }

    if (hasPushedRoomUrl.current) {
      hasPushedRoomUrl.current = false;
      pushPath(ROOT_PATH);
    }
  }, [inMeeting, roomId]);

  // ── URL -> state ──
  useEffect(() => {
    const handlePopState = () => {
      const current = latestRef.current;
      const targetRoomId = parseRoomPath(window.location.pathname);

      if (!targetRoomId && current.inMeeting) {
        // Back out of a room: `/room/<id>` -> `/`.
        current.onExitRoom();
        return;
      }

      if (targetRoomId && !current.inMeeting) {
        // Forward into a room: `/` -> `/room/<id>`.
        current.onEnterRoom(targetRoomId);
      }

      // Navigating straight from one room URL to another cannot occur: leaving
      // always pushes `/` between two rooms, and landing on `/` exits first.
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  return initialRoomId;
}
