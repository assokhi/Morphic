/**
 * Emoji reaction plugin.
 *
 * Broadcasts short-lived floating reactions over the RTCDataChannel. Each
 * reaction carries its own id so the UI can expire exactly one element after
 * the animation finishes, even when several land at once.
 */

import { BUS, DATA_CHANNEL_MESSAGE_TYPES } from '../constants/events';
import { createDataChannelPlugin } from './createDataChannelPlugin';

/**
 * @typedef {object} EmojiSendIntent
 * @property {string} emoji
 * @property {string} senderName
 */

/**
 * Generate a collision-resistant id for one reaction.
 * Timestamp keeps ids roughly ordered; the random suffix separates reactions
 * fired within the same millisecond.
 *
 * @returns {string}
 */
function createReactionId() {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

const emojiPlugin = createDataChannelPlugin({
  name: 'emojiReaction',
  messageType: DATA_CHANNEL_MESSAGE_TYPES.EMOJI,
  sendEvent: BUS.EMOJI_SEND,
  receiveEvent: BUS.EMOJI_RECEIVED,

  /**
   * @param {EmojiSendIntent} intent
   * @returns {{ emoji: string, senderName: string, id: string }}
   */
  buildMessage: ({ emoji, senderName }) => ({
    emoji,
    senderName,
    id: createReactionId()
  })
});

export default emojiPlugin;
