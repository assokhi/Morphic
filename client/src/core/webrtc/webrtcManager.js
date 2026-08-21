/**
 * WebRTCManager — the negotiation state machine and composition root for media.
 *
 * Owns no media or transport itself; it delegates to four collaborators and
 * translates between EventBus topics and their methods:
 *
 *   MediaController        local camera/mic
 *   ScreenShareController  display capture and track swapping
 *   DataChannelHub         peer-to-peer messaging
 *   PeerRegistry           per-peer bookkeeping
 *
 * Negotiation flow (mesh, N-1 connections per participant):
 *
 *   joiner receives "room:joined" with the roster
 *     - for each existing peer: createOffer -> setLocalDescription -> send
 *   existing peer receives "signal:offer"
 *     - setRemoteDescription -> createAnswer -> setLocalDescription -> send
 *   joiner receives "signal:answer" -> setRemoteDescription
 *   both sides trickle ICE candidates until a working path is found
 *
 * Once ICE succeeds, audio and video flow directly between browsers; the
 * signaling server never sees a media packet.
 */

import eventBus from '../eventBus';
import { BUS } from '../../constants/events';
import PeerRegistry from './peerRegistry';
import MediaController from './mediaController';
import ScreenShareController from './screenShareController';
import DataChannelHub from './dataChannelHub';
import { createPeerConnection } from './peerConnectionFactory';
import { ensureIceServers } from './iceServers';

class WebRTCManager {
  constructor() {
    this._peerRegistry = new PeerRegistry();
    this._media = new MediaController();
    this._dataChannels = new DataChannelHub({ peerRegistry: this._peerRegistry });
    this._screenShare = new ScreenShareController({
      peerRegistry: this._peerRegistry,
      getCameraTrack: () => this._media.getCameraTrack()
    });

    /** Bus unsubscribe functions, released by dispose(). @type {Array<() => void>} */
    this._busUnsubs = [];
    this._bindEvents();
  }

  // ─── Public API (also reachable through the bus) ──────────────────

  /**
   * @param {MediaStreamConstraints} [constraints]
   * @returns {Promise<MediaStream|null>}
   */
  acquireLocalStream(constraints) {
    return this._media.acquireLocalStream(constraints);
  }

  /** @returns {MediaStream|null} */
  getLocalStream() {
    return this._media.getLocalStream();
  }

  /** @returns {Promise<MediaStream|null>} */
  startScreenShare() {
    return this._screenShare.start();
  }

  /** @returns {Promise<void>} */
  stopScreenShare() {
    return this._screenShare.stop();
  }

  /**
   * @param {import('../../types').DataChannelMessage} message
   * @returns {number} Number of peers the message reached.
   */
  sendData(message) {
    return this._dataChannels.broadcast(message);
  }

  /**
   * Close every peer connection and release all local devices.
   * Safe to call more than once.
   * @returns {void}
   */
  destroy() {
    this._screenShare.dispose();
    for (const remoteId of this._peerRegistry.peerIds) this._closePeer(remoteId);
    this._media.stop();
  }

  /**
   * Full teardown including bus subscriptions. Intended for tests — the
   * app-wide singleton lives for the lifetime of the page.
   * @returns {void}
   */
  dispose() {
    this.destroy();
    for (const unsubscribe of this._busUnsubs) unsubscribe();
    this._busUnsubs = [];
  }

  // ─── Bus wiring ───────────────────────────────────────────────────

  /**
   * Subscribe every topic this manager reacts to.
   * Each entry is [topic, handler], kept flat so the whole surface is visible.
   * @returns {void}
   */
  _bindEvents() {
    /** @type {Array<[string, (payload: any) => void]>} */
    const routes = [
      [BUS.ROOM_JOINED, ({ peers }) => this._offerToExistingPeers(peers)],
      [BUS.SIGNAL_OFFER, (payload) => this._handleOffer(payload)],
      [BUS.SIGNAL_ANSWER, (payload) => this._handleAnswer(payload)],
      [BUS.SIGNAL_ICE_CANDIDATE, (payload) => this._handleIceCandidate(payload)],
      [BUS.PEER_LEFT, ({ socketId }) => this._closePeer(socketId)],

      [BUS.UI_TOGGLE_MIC, () => this._media.toggleMicrophone()],
      [BUS.UI_TOGGLE_CAMERA, () => this._media.toggleCamera()],
      [BUS.UI_TOGGLE_SCREENSHARE, () => this._screenShare.toggle()],
      [BUS.UI_LEAVE, () => this._handleLeave()],

      [BUS.DATACHANNEL_SEND, (message) => this._dataChannels.broadcast(message)]
    ];

    for (const [topic, handler] of routes) {
      this._busUnsubs.push(eventBus.on(topic, handler));
    }
  }

  // ─── Negotiation ──────────────────────────────────────────────────

  /**
   * Open an initiator-side connection to every peer already in the room.
   *
   * @param {import('../../types').PeerInfo[]} peers
   * @returns {void}
   */
  async _offerToExistingPeers(peers) {
    // TURN credentials arrive over the network, so wait for them before the
    // first connection is built. Skipping this would silently strand every
    // participant behind symmetric NAT on a STUN-only configuration — exactly
    // the case TURN exists to serve.
    await ensureIceServers();

    for (const peer of peers) {
      this._createPeerConnection(peer.socketId, true);
    }
  }

  /**
   * Answer an inbound offer, creating the connection if this is first contact.
   *
   * @param {{ from: string, sdp: RTCSessionDescriptionInit }} payload
   * @returns {Promise<void>}
   */
  async _handleOffer({ from, sdp }) {
    // Same reason as the initiator path: the answering side needs the relay too.
    await ensureIceServers();

    const pc = this._peerRegistry.getConnection(from) ?? this._createPeerConnection(from, false);

    await pc.setRemoteDescription(new RTCSessionDescription(sdp));
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);

    eventBus.emit(BUS.SIGNAL_SEND_ANSWER, { to: from, sdp: pc.localDescription });
  }

  /**
   * Apply the remote answer, completing the offer/answer exchange.
   *
   * @param {{ from: string, sdp: RTCSessionDescriptionInit }} payload
   * @returns {Promise<void>}
   */
  async _handleAnswer({ from, sdp }) {
    const pc = this._peerRegistry.getConnection(from);
    if (!pc) return;

    await pc.setRemoteDescription(new RTCSessionDescription(sdp));
  }

  /**
   * Add a trickled ICE candidate.
   *
   * A rejected candidate is logged rather than thrown: ICE is designed to
   * tolerate losing individual candidates as long as one pair succeeds.
   *
   * @param {{ from: string, candidate: RTCIceCandidateInit }} payload
   * @returns {Promise<void>}
   */
  async _handleIceCandidate({ from, candidate }) {
    const pc = this._peerRegistry.getConnection(from);
    if (!pc) return;

    try {
      await pc.addIceCandidate(new RTCIceCandidate(candidate));
    } catch (err) {
      console.warn('[WebRTCManager] ICE candidate error:', err);
    }
  }

  /**
   * Build a connection to one peer and, as initiator, start negotiation.
   *
   * @param {string} remoteId
   * @param {boolean} isInitiator
   * @returns {RTCPeerConnection}
   */
  _createPeerConnection(remoteId, isInitiator) {
    const pc = createPeerConnection({
      remoteId,
      isInitiator,
      deps: {
        peerRegistry: this._peerRegistry,
        dataChannelHub: this._dataChannels,
        getLocalStream: () => this._media.getLocalStream(),
        onScreenShareCatchUp: (id) => this._screenShare.applyToNewPeer(id),
        onConnectionFailed: (id) => this._handleConnectionFailed(id)
      }
    });

    if (isInitiator) this._negotiate(pc, remoteId);
    return pc;
  }

  /**
   * Create and publish an offer for a freshly built connection.
   *
   * @param {RTCPeerConnection} pc
   * @param {string} remoteId
   * @returns {Promise<void>}
   */
  async _negotiate(pc, remoteId) {
    try {
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      eventBus.emit(BUS.SIGNAL_SEND_OFFER, { to: remoteId, sdp: pc.localDescription });
    } catch (err) {
      console.error('[WebRTCManager] Negotiation failed:', err);
    }
  }

  // ─── Teardown ─────────────────────────────────────────────────────

  /**
   * Tear down a peer whose ICE transport reached a terminal state.
   * @param {string} remoteId
   * @returns {void}
   */
  _handleConnectionFailed(remoteId) {
    this._closePeer(remoteId);
    eventBus.emit(BUS.PEER_CONNECTION_LOST, { socketId: remoteId });
  }

  /**
   * Close one peer connection and drop all of its bookkeeping.
   * @param {string} remoteId
   * @returns {void}
   */
  _closePeer(remoteId) {
    const pc = this._peerRegistry.getConnection(remoteId);
    if (!pc) return;

    pc.close();
    this._peerRegistry.delete(remoteId);
    eventBus.emit(BUS.MEDIA_REMOTE_TRACK_REMOVED, { socketId: remoteId });
  }

  /**
   * Handle the user leaving: release everything locally, then tell the server.
   * @returns {void}
   */
  _handleLeave() {
    this.destroy();
    eventBus.emit(BUS.ROOM_LEAVE);
  }
}

export { WebRTCManager };
export default WebRTCManager;
