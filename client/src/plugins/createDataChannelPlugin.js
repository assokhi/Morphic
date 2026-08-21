/**
 * Factory for plugins that relay a single message type over the DataChannel.
 *
 * Chat and emoji reactions follow an identical three-step shape:
 *
 *   1. UI publishes a "send" intent on the bus.
 *   2. The plugin stamps a `type`, broadcasts it to peers, and echoes it back
 *      locally so the sender sees their own message immediately.
 *   3. Inbound DataChannel frames matching that `type` are republished as a
 *      "received" event with the `type` discriminator stripped.
 *
 * Writing that shape once removes the duplication between the two plugins and
 * makes a new peer-to-peer message type a five-line file.
 *
 * @typedef {import('../types').Plugin} Plugin
 */

import { BUS } from '../constants/events';

/**
 * Shallow-copy an object without one key.
 *
 * @param {Record<string, unknown>} source
 * @param {string} key
 * @returns {Record<string, unknown>}
 */
function omit(source, key) {
  const copy = { ...source };
  delete copy[key];
  return copy;
}

/**
 * @template TSendPayload
 * @param {object} spec
 * @param {string} spec.name Unique plugin id.
 * @param {string} spec.messageType Value of the `type` field on the wire.
 * @param {string} spec.sendEvent Bus topic the UI publishes to.
 * @param {string} spec.receiveEvent Bus topic the UI subscribes to.
 * @param {(payload: TSendPayload) => Record<string, unknown>} spec.buildMessage
 *   Maps the UI intent to the message body, excluding `type`.
 * @returns {Plugin}
 */
export function createDataChannelPlugin({ name, messageType, sendEvent, receiveEvent, buildMessage }) {
  return {
    name,

    /**
     * @param {import('../core/eventBus').EventBus} eventBus
     * @returns {void}
     */
    init(eventBus) {
      /** @type {Array<() => void>} */
      this._unsubs = [
        eventBus.on(sendEvent, (payload) => {
          const message = { type: messageType, ...buildMessage(payload) };

          eventBus.emit(BUS.DATACHANNEL_SEND, message);
          // Echo locally: the DataChannel never loops a message back to its sender.
          eventBus.emit(receiveEvent, { ...message, isLocal: true });
        }),

        eventBus.on(BUS.DATACHANNEL_MESSAGE, (data) => {
          if (data?.type !== messageType) return;

          // Strip the discriminator: consumers already know what they subscribed to.
          eventBus.emit(receiveEvent, { ...omit(data, 'type'), isLocal: false });
        })
      ];
    },

    /** @returns {void} */
    destroy() {
      this._unsubs?.forEach((unsubscribe) => unsubscribe());
      this._unsubs = null;
    }
  };
}
