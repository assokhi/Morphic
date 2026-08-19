/**
 * Text chat plugin.
 *
 * Carries chat messages peer-to-peer over the RTCDataChannel — the signaling
 * server never sees message content, and no database stores it.
 */

import { BUS, DATA_CHANNEL_MESSAGE_TYPES } from '../constants/events';
import { createDataChannelPlugin } from './createDataChannelPlugin';

/**
 * @typedef {object} ChatSendIntent
 * @property {string} text
 * @property {string} senderName
 */

const chatPlugin = createDataChannelPlugin({
  name: 'textChat',
  messageType: DATA_CHANNEL_MESSAGE_TYPES.CHAT,
  sendEvent: BUS.CHAT_SEND,
  receiveEvent: BUS.CHAT_RECEIVED,

  /**
   * @param {ChatSendIntent} intent
   * @returns {{ text: string, senderName: string, timestamp: number }}
   */
  buildMessage: ({ text, senderName }) => ({
    text,
    senderName,
    timestamp: Date.now()
  })
});

export default chatPlugin;
