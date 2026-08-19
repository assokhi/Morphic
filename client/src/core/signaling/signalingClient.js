/**
 * SignalingClient — the only module that knows Socket.IO exists.
 *
 * It is a pure translation layer in both directions:
 *
 *   server ──socket.on──▶ eventBus.emit   (inbound frames become bus topics)
 *   eventBus.on ──socket.emit──▶ server   (outbound intents become frames)
 *
 * Because the WebRTC layer only ever talks to the bus, swapping this transport
 * for raw WebSockets, SSE or a mock in tests requires no changes elsewhere.
 */

import { io } from 'socket.io-client';
import eventBus from '../eventBus';
import { config } from '../../config';
import { WIRE, BUS, RELAYED_WIRE_EVENTS } from '../../constants/events';

/**
 * Bus topics that map 1:1 onto an outbound socket frame.
 * @type {ReadonlyArray<{ busEvent: string, wireEvent: string }>}
 */
const OUTBOUND_ROUTES = Object.freeze([
  { busEvent: BUS.SIGNAL_SEND_OFFER, wireEvent: WIRE.SIGNAL_OFFER },
  { busEvent: BUS.SIGNAL_SEND_ANSWER, wireEvent: WIRE.SIGNAL_ANSWER },
  { busEvent: BUS.SIGNAL_SEND_ICE_CANDIDATE, wireEvent: WIRE.SIGNAL_ICE_CANDIDATE },
  { busEvent: BUS.ROOM_JOIN, wireEvent: WIRE.ROOM_JOIN },
  { busEvent: BUS.ROOM_LEAVE, wireEvent: WIRE.ROOM_LEAVE }
]);

class SignalingClient {
  constructor() {
    /** @type {import('socket.io-client').Socket|null} */
    this._socket = null;
    /** Bus unsubscribe functions, released on `disconnect`. @type {Array<() => void>} */
    this._busUnsubs = [];
  }

  /**
   * Open the signaling connection and wire both directions.
   *
   * Idempotent: calling it while already connected is a no-op, which prevents
   * duplicate bus subscriptions under React StrictMode's double-mount.
   *
   * @param {string} [serverUrl] Overrides `config.signaling.serverUrl`.
   * @returns {void}
   */
  connect(serverUrl) {
    if (this._socket) return;

    const url = serverUrl || config.signaling.serverUrl || window.location.origin;
    this._socket = io(url, { transports: config.signaling.transports });

    this._bindConnectionLifecycle();
    this._bindInboundRelay();
    this._bindOutboundRoutes();
  }

  /** @returns {string|null} This client's socket id, or `null` while disconnected. */
  get socketId() {
    return this._socket?.id ?? null;
  }

  /**
   * Close the transport and release every bus subscription, so a later
   * `connect()` starts from a clean slate instead of double-emitting.
   * @returns {void}
   */
  disconnect() {
    for (const unsubscribe of this._busUnsubs) unsubscribe();
    this._busUnsubs = [];

    this._socket?.disconnect();
    this._socket = null;
  }

  /** Publish transport up/down transitions onto the bus. @returns {void} */
  _bindConnectionLifecycle() {
    this._socket.on('connect', () => {
      eventBus.emit(BUS.SIGNALING_CONNECTED, { socketId: this._socket?.id ?? null });
    });

    this._socket.on('disconnect', (reason) => {
      eventBus.emit(BUS.SIGNALING_DISCONNECTED, { reason });
    });
  }

  /** Re-publish every inbound server frame onto the bus verbatim. @returns {void} */
  _bindInboundRelay() {
    for (const wireEvent of RELAYED_WIRE_EVENTS) {
      this._socket.on(wireEvent, (payload) => eventBus.emit(wireEvent, payload));
    }
  }

  /** Forward outbound bus intents to the server. @returns {void} */
  _bindOutboundRoutes() {
    for (const { busEvent, wireEvent } of OUTBOUND_ROUTES) {
      this._busUnsubs.push(
        eventBus.on(busEvent, (payload) => this._socket?.emit(wireEvent, payload))
      );
    }
  }
}

/** Singleton — one signaling connection per browser tab. */
const signalingClient = new SignalingClient();

export { SignalingClient };
export default signalingClient;
