/**
 * DataChannelHub — the peer-to-peer message transport.
 *
 * Chat, emoji reactions and screen-share notices all travel over the same
 * RTCDataChannel; a `type` field on each payload lets plugins filter for their
 * own messages. Since the channel rides the existing peer connection, these
 * features cost no extra server infrastructure.
 *
 * @typedef {import('../../types').DataChannelMessage} DataChannelMessage
 */

import eventBus from '../eventBus';
import { BUS } from '../../constants/events';

class DataChannelHub {
  /**
   * @param {object} deps
   * @param {import('./peerRegistry').default} deps.peerRegistry Where channels are tracked.
   */
  constructor({ peerRegistry }) {
    this._peerRegistry = peerRegistry;
  }

  /**
   * Track a channel and forward its messages onto the bus.
   *
   * Applies to both sides: the initiator's `createDataChannel` result and the
   * responder's `ondatachannel` event.
   *
   * @param {RTCDataChannel} channel
   * @param {string} remoteId Peer this channel belongs to.
   * @returns {void}
   */
  attach(channel, remoteId) {
    this._peerRegistry.setDataChannel(remoteId, channel);

    channel.onmessage = (event) => this._handleMessage(event, remoteId);
    channel.onclose = () => this._peerRegistry.deleteDataChannel(remoteId);
  }

  /**
   * Broadcast a message to every peer whose channel is open.
   *
   * Closed or still-connecting channels are skipped rather than queued —
   * chat and reactions are ephemeral, so a late-joining peer has no history.
   *
   * @param {DataChannelMessage} message Must be JSON-serialisable.
   * @returns {number} How many peers the message reached.
   */
  broadcast(message) {
    const payload = JSON.stringify(message);
    let delivered = 0;

    for (const channel of this._peerRegistry.dataChannels) {
      if (channel.readyState !== 'open') continue;
      channel.send(payload);
      delivered += 1;
    }

    return delivered;
  }

  /**
   * Parse an inbound frame and republish it, stamped with its sender.
   *
   * Malformed JSON is dropped silently: the channel is attacker-reachable and a
   * bad frame must not break the session.
   *
   * @param {MessageEvent} event
   * @param {string} remoteId
   * @returns {void}
   */
  _handleMessage(event, remoteId) {
    let message;
    try {
      message = JSON.parse(event.data);
    } catch {
      return;
    }

    eventBus.emit(BUS.DATACHANNEL_MESSAGE, { from: remoteId, ...message });
  }
}

export default DataChannelHub;
