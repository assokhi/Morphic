/**
 * MediaController — owns the local camera/microphone stream.
 *
 * Sole owner of `getUserMedia` and of track enable/disable. Muting flips
 * `track.enabled` rather than stopping the track: the sender keeps transmitting
 * silence/black, so no renegotiation is needed and unmuting is instant.
 */

import eventBus from '../eventBus';
import { config } from '../../config';
import { BUS } from '../../constants/events';

class MediaController {
  constructor() {
    /** @type {MediaStream|null} */
    this._localStream = null;
  }

  /**
   * Prompt for camera/mic access and publish the resulting stream.
   *
   * Never throws: a denied or missing device is reported on `media:error` so
   * the UI can degrade instead of crashing.
   *
   * @param {MediaStreamConstraints} [constraints]
   * @returns {Promise<MediaStream|null>} The stream, or `null` on failure.
   */
  async acquireLocalStream(constraints = config.media.defaultConstraints) {
    try {
      this._localStream = await navigator.mediaDevices.getUserMedia(constraints);
      eventBus.emit(BUS.MEDIA_LOCAL_STREAM_READY, { stream: this._localStream });
      return this._localStream;
    } catch (err) {
      console.error('[MediaController] getUserMedia failed:', err);
      eventBus.emit(BUS.MEDIA_ERROR, { error: err.message });
      return null;
    }
  }

  /** @returns {MediaStream|null} The local stream, if acquired. */
  getLocalStream() {
    return this._localStream;
  }

  /** @returns {MediaStreamTrack|undefined} The local camera track. */
  getCameraTrack() {
    return this._localStream?.getVideoTracks()[0];
  }

  /**
   * Toggle every local audio track and announce the new state.
   * @returns {void}
   */
  toggleMicrophone() {
    this._toggleTracks(this._localStream?.getAudioTracks(), BUS.MEDIA_MIC_TOGGLED);
  }

  /**
   * Toggle every local video track and announce the new state.
   * @returns {void}
   */
  toggleCamera() {
    this._toggleTracks(this._localStream?.getVideoTracks(), BUS.MEDIA_CAMERA_TOGGLED);
  }

  /**
   * Stop all local tracks, releasing the camera light and mic.
   * @returns {void}
   */
  stop() {
    if (!this._localStream) return;

    for (const track of this._localStream.getTracks()) track.stop();
    this._localStream = null;
  }

  /**
   * Flip `enabled` on each track and emit the resulting state.
   *
   * @param {MediaStreamTrack[]|undefined} tracks
   * @param {string} busEvent Topic announcing the new enabled state.
   * @returns {void}
   */
  _toggleTracks(tracks, busEvent) {
    if (!tracks?.length) return;

    for (const track of tracks) {
      track.enabled = !track.enabled;
      eventBus.emit(busEvent, { enabled: track.enabled });
    }
  }
}

export default MediaController;
