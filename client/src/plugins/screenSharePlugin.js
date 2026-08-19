/**
 * Screen share plugin — presence notifications only.
 *
 * The capture and track-swapping logic lives in ScreenShareController; this
 * plugin exists so peers are *told* a share started or stopped, which lets a
 * receiving client highlight the presenter's tile. Unregistering it disables
 * the notifications without touching the media path.
 *
 * @typedef {import('../types').Plugin} Plugin
 */

import { BUS, DATA_CHANNEL_MESSAGE_TYPES } from '../constants/events';

/** Local bus topic -> value of the broadcast `action` field. */
const NOTIFICATIONS = Object.freeze([
  { busEvent: BUS.SCREENSHARE_STARTED, action: 'started' },
  { busEvent: BUS.SCREENSHARE_STOPPED, action: 'stopped' }
]);

/** @type {Plugin} */
const screenSharePlugin = {
  name: 'screenShare',

  /**
   * @param {import('../core/eventBus').EventBus} eventBus
   * @returns {void}
   */
  init(eventBus) {
    this._unsubs = NOTIFICATIONS.map(({ busEvent, action }) =>
      eventBus.on(busEvent, () => {
        eventBus.emit(BUS.DATACHANNEL_SEND, {
          type: DATA_CHANNEL_MESSAGE_TYPES.SCREENSHARE,
          action
        });
      })
    );
  },

  /** @returns {void} */
  destroy() {
    this._unsubs?.forEach((unsubscribe) => unsubscribe());
    this._unsubs = null;
  }
};

export default screenSharePlugin;
