/**
 * Shared JSDoc type definitions for the client.
 *
 * Runtime-free. Import a type with
 * `@typedef {import('../types').PeerInfo} PeerInfo` so editors and
 * `tsc --checkJs` can verify contracts without a TypeScript build step.
 */

/**
 * A remote participant as announced by the signaling server.
 * @typedef {object} PeerInfo
 * @property {string} socketId Stable per-connection id; the peer's address.
 * @property {string} displayName
 */

/**
 * Payload of `room:joined` — the roster the joiner must offer to.
 * @typedef {object} RoomJoinedPayload
 * @property {string} roomId
 * @property {PeerInfo[]} peers Participants already present.
 */

/**
 * Anything sent over the DataChannel. `type` selects the interested plugin.
 * @typedef {object} DataChannelMessage
 * @property {string} type One of DATA_CHANNEL_MESSAGE_TYPES.
 * @property {string} [from] Sender's socket id — stamped on receive, never sent.
 */

/**
 * A chat message as rendered by the UI.
 * @typedef {object} ChatMessage
 * @property {string} text
 * @property {string} senderName
 * @property {number} timestamp Epoch milliseconds.
 * @property {boolean} isLocal `true` for messages this client sent.
 * @property {string} [from] Sender's socket id (remote messages only).
 */

/**
 * A floating emoji reaction.
 * @typedef {object} EmojiReaction
 * @property {string} emoji
 * @property {string} senderName
 * @property {string} id Unique key, also used to expire the reaction.
 * @property {boolean} isLocal
 * @property {string} [from]
 */

/**
 * Plugin contract enforced by PluginManager.
 * @typedef {object} Plugin
 * @property {string} name Unique id; re-registering the same name is a no-op.
 * @property {(eventBus: import('../core/eventBus').default) => void} init
 * @property {(eventBus: import('../core/eventBus').default) => void} destroy
 */

export {};
