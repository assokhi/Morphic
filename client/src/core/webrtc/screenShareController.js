/**
 * ScreenShareController — captures the display and swaps it into live calls.
 *
 * Uses `RTCRtpSender.replaceTrack()` rather than adding a second video track,
 * so the screen replaces the camera on the existing m-line. That avoids an SDP
 * renegotiation round-trip and works uniformly across browsers.
 */

import eventBus from '../eventBus';
import { config } from '../../config';
import { BUS } from '../../constants/events';

class ScreenShareController {
  /**
   * @param {object} deps
   * @param {import('./peerRegistry').default} deps.peerRegistry Source of the video senders to swap.
   * @param {() => MediaStreamTrack|undefined} deps.getCameraTrack Resolves the track to restore on stop.
   */
  constructor({ peerRegistry, getCameraTrack }) {
    this._peerRegistry = peerRegistry;
    this._getCameraTrack = getCameraTrack;
    /** @type {MediaStream|null} */
    this._screenStream = null;
  }

  /** @returns {boolean} Whether a capture is currently active. */
  get isSharing() {
    return this._screenStream !== null;
  }

  /** @returns {MediaStreamTrack|undefined} The active screen track, if any. */
  getScreenTrack() {
    return this._screenStream?.getVideoTracks()[0];
  }

  /**
   * Prompt for a screen/window/tab and push it to every peer.
   *
   * Never throws: the user cancelling the picker is the common path and simply
   * yields `null`.
   *
   * @returns {Promise<MediaStream|null>}
   */
  async start() {
    try {
      this._screenStream = await navigator.mediaDevices.getDisplayMedia(
        config.media.screenShareConstraints
      );

      const screenTrack = this._screenStream.getVideoTracks()[0];
      await this._replaceOutgoingVideo(screenTrack);

      // The browser's own "Stop sharing" bar ends the track without telling us,
      // so mirror that back into our state.
      screenTrack.onended = () => this.stop();

      eventBus.emit(BUS.SCREENSHARE_STARTED, { stream: this._screenStream });
      return this._screenStream;
    } catch (err) {
      console.error('[ScreenShareController] getDisplayMedia failed:', err);
      return null;
    }
  }

  /**
   * End the capture and restore the camera track on every peer.
   * @returns {Promise<void>}
   */
  async stop() {
    if (!this._screenStream) return;

    for (const track of this._screenStream.getTracks()) track.stop();
    this._screenStream = null;

    const cameraTrack = this._getCameraTrack();
    if (cameraTrack) await this._replaceOutgoingVideo(cameraTrack);

    eventBus.emit(BUS.SCREENSHARE_STOPPED);
  }

  /**
   * Start if idle, stop if sharing.
   * @returns {Promise<void>}
   */
  async toggle() {
    if (this.isSharing) {
      await this.stop();
    } else {
      await this.start();
    }
  }

  /**
   * Point a single peer's video sender at the active screen track.
   *
   * Called when a peer joins mid-share, so late arrivals see the screen rather
   * than the camera.
   *
   * @param {string} remoteId
   * @returns {void}
   */
  applyToNewPeer(remoteId) {
    const screenTrack = this.getScreenTrack();
    const sender = this._peerRegistry.getVideoSender(remoteId);
    if (screenTrack && sender) sender.replaceTrack(screenTrack);
  }

  /**
   * Swap the outgoing video track on every peer connection.
   *
   * @param {MediaStreamTrack} track
   * @returns {Promise<void>}
   */
  async _replaceOutgoingVideo(track) {
    await Promise.all(
      this._peerRegistry.videoSenders.map((sender) => sender.replaceTrack(track))
    );
  }

  /** Stop capture without notifying peers — for full teardown. @returns {void} */
  dispose() {
    if (!this._screenStream) return;

    for (const track of this._screenStream.getTracks()) track.stop();
    this._screenStream = null;
  }
}

export default ScreenShareController;
