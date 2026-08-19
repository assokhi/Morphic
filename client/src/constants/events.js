/**
 * Event contract — every string that crosses a module boundary.
 *
 * The app has two event surfaces and this file is the single source of truth
 * for both:
 *
 *  - WIRE  — Socket.IO events exchanged with the signaling server. These MUST
 *            stay byte-identical to `server/signaling/events.js`.
 *  - BUS   — in-process EventBus topics. No module imports another module's
 *            functions; they publish and subscribe to these instead.
 *
 * Some names appear in both maps: an inbound wire event is re-published on the
 * bus under the same name, so `signal:offer` means "an offer arrived" in either
 * context. Outbound intents are distinguished by a `send-` infix
 * (`signal:send-offer`) so a relayed frame can never loop back on itself.
 */

/** Socket.IO event names spoken with the server. @readonly */
export const WIRE = Object.freeze({
  // client → server
  ROOM_JOIN: 'room:join',
  ROOM_LEAVE: 'room:leave',
  SIGNAL_OFFER: 'signal:offer',
  SIGNAL_ANSWER: 'signal:answer',
  SIGNAL_ICE_CANDIDATE: 'signal:ice-candidate',
  // server → client
  ROOM_JOINED: 'room:joined',
  ROOM_FULL: 'room:full',
  PEER_JOINED: 'peer:joined',
  PEER_LEFT: 'peer:left'
});

/** In-process EventBus topics. @readonly */
export const BUS = Object.freeze({
  // ── Signaling transport status ──
  SIGNALING_CONNECTED: 'signaling:connected',
  SIGNALING_DISCONNECTED: 'signaling:disconnected',

  // ── Room lifecycle (inbound, re-published from the wire) ──
  ROOM_JOINED: 'room:joined',
  ROOM_FULL: 'room:full',
  PEER_JOINED: 'peer:joined',
  PEER_LEFT: 'peer:left',
  PEER_CONNECTION_LOST: 'peer:connection-lost',

  // ── Room intents (outbound, consumed by SignalingClient) ──
  ROOM_JOIN: 'room:join',
  ROOM_LEAVE: 'room:leave',

  // ── WebRTC negotiation (inbound) ──
  SIGNAL_OFFER: 'signal:offer',
  SIGNAL_ANSWER: 'signal:answer',
  SIGNAL_ICE_CANDIDATE: 'signal:ice-candidate',

  // ── WebRTC negotiation (outbound intents) ──
  SIGNAL_SEND_OFFER: 'signal:send-offer',
  SIGNAL_SEND_ANSWER: 'signal:send-answer',
  SIGNAL_SEND_ICE_CANDIDATE: 'signal:send-ice-candidate',

  // ── Media state ──
  MEDIA_LOCAL_STREAM_READY: 'media:local-stream-ready',
  MEDIA_ERROR: 'media:error',
  MEDIA_REMOTE_TRACK_ADDED: 'media:remote-track-added',
  MEDIA_REMOTE_TRACK_REMOVED: 'media:remote-track-removed',
  MEDIA_MIC_TOGGLED: 'media:mic-toggled',
  MEDIA_CAMERA_TOGGLED: 'media:camera-toggled',

  // ── Screen share ──
  SCREENSHARE_STARTED: 'screenshare:started',
  SCREENSHARE_STOPPED: 'screenshare:stopped',

  // ── DataChannel transport ──
  DATACHANNEL_SEND: 'datachannel:send',
  DATACHANNEL_MESSAGE: 'datachannel:message',

  // ── UI intents ──
  UI_TOGGLE_MIC: 'ui:toggle-mic',
  UI_TOGGLE_CAMERA: 'ui:toggle-camera',
  UI_TOGGLE_SCREENSHARE: 'ui:toggle-screenshare',
  UI_LEAVE: 'ui:leave',

  // ── Plugin: chat ──
  CHAT_SEND: 'chat:send',
  CHAT_RECEIVED: 'chat:received',

  // ── Plugin: emoji ──
  EMOJI_SEND: 'emoji:send',
  EMOJI_RECEIVED: 'emoji:received'
});

/**
 * Wire events relayed verbatim onto the bus when they arrive from the server.
 * @type {readonly string[]}
 */
export const RELAYED_WIRE_EVENTS = Object.freeze([
  WIRE.ROOM_JOINED,
  WIRE.ROOM_FULL,
  WIRE.PEER_JOINED,
  WIRE.PEER_LEFT,
  WIRE.SIGNAL_OFFER,
  WIRE.SIGNAL_ANSWER,
  WIRE.SIGNAL_ICE_CANDIDATE
]);

/** `type` discriminator carried inside every DataChannel payload. @readonly */
export const DATA_CHANNEL_MESSAGE_TYPES = Object.freeze({
  CHAT: 'chat',
  EMOJI: 'emoji',
  SCREENSHARE: 'screenshare'
});
