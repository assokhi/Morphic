/**
 * WebRTC layer entry point.
 *
 * Exposes the app-wide singleton plus the class itself, so tests can build
 * isolated instances instead of sharing module-level state.
 */

import { WebRTCManager } from './webrtcManager';

/** Singleton — one media stack per browser tab. */
const webrtcManager = new WebRTCManager();

export { WebRTCManager };
export default webrtcManager;
