/**
 * useSessionRuntime — boots the non-React runtime for the app's lifetime.
 *
 * Opens the signaling connection and registers the plugin set, then tears both
 * down on unmount. Kept apart from `useMeeting` so meeting state can be tested
 * without a live socket, and so the wiring runs exactly once regardless of how
 * many components read meeting state.
 */

import { useEffect, useRef } from 'react';
import eventBus from '../core/eventBus';
import signalingClient from '../core/signaling/signalingClient';
import { ensureIceServers } from '../core/webrtc/iceServers';
import PluginManager from '../core/pluginManager';
import { defaultPlugins } from '../plugins';

/**
 * @param {import('../types').Plugin[]} [plugins] Overridable for tests.
 * @returns {void}
 */
export function useSessionRuntime(plugins = defaultPlugins) {
  const pluginsRef = useRef(plugins);

  useEffect(() => {
    signalingClient.connect();

    // Warm the TURN credentials while the user is still on the join screen, so
    // the first peer connection does not have to wait on a network round trip.
    ensureIceServers();

    const pluginManager = new PluginManager(eventBus);
    pluginManager.registerAll(pluginsRef.current);

    return () => {
      pluginManager.unregisterAll();
      signalingClient.disconnect();
    };
  }, []);
}
