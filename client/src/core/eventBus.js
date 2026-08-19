/**
 * EventBus — the pub/sub spine every module communicates through.
 *
 * No module imports another module's functions; they publish and subscribe to
 * topics from `constants/events.js` instead. That is what makes features
 * pluggable: a plugin can observe or inject any topic without the core knowing
 * it exists.
 *
 * A handler that throws is logged and skipped so one bad subscriber cannot
 * break delivery to the others.
 */

/** @template T @typedef {(payload: T) => void} EventHandler */
/** @typedef {() => void} Unsubscribe */

class EventBus {
  constructor() {
    /** @type {Map<string, Set<EventHandler<any>>>} */
    this._listeners = new Map();
  }

  /**
   * Subscribe to a topic.
   *
   * @template T
   * @param {string} event Topic name, from `constants/events.js`.
   * @param {EventHandler<T>} handler
   * @returns {Unsubscribe} Call to remove this handler — keep it and call it on teardown.
   */
  on(event, handler) {
    let handlers = this._listeners.get(event);
    if (!handlers) {
      handlers = new Set();
      this._listeners.set(event, handlers);
    }
    handlers.add(handler);
    return () => this.off(event, handler);
  }

  /**
   * Remove a previously registered handler.
   *
   * @param {string} event
   * @param {EventHandler<any>} handler Must be the same reference passed to `on`.
   * @returns {void}
   */
  off(event, handler) {
    const handlers = this._listeners.get(event);
    if (!handlers) return;

    handlers.delete(handler);
    if (handlers.size === 0) this._listeners.delete(event);
  }

  /**
   * Publish to every subscriber of a topic, synchronously and in subscription
   * order.
   *
   * @template T
   * @param {string} event
   * @param {T} [payload]
   * @returns {void}
   */
  emit(event, payload) {
    const handlers = this._listeners.get(event);
    if (!handlers) return;

    // Iterate a copy: a handler may unsubscribe itself mid-dispatch.
    for (const handler of [...handlers]) {
      try {
        handler(payload);
      } catch (err) {
        console.error(`[EventBus] Error in "${event}":`, err);
      }
    }
  }

  /**
   * Drop every subscription. Intended for tests and full teardown.
   * @returns {void}
   */
  clear() {
    this._listeners.clear();
  }
}

/** Process-wide singleton — every module shares this instance. */
const eventBus = new EventBus();

export { EventBus };
export default eventBus;
