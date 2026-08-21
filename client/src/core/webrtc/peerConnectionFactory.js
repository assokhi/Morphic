/**
 * Peer connection factory — builds one fully wired RTCPeerConnection.
 *
 * Isolated from WebRTCManager so the "what a connection looks like" decisions
 * (ICE servers, which tracks to attach, which events to publish) live in one
 * readable place, separate from the negotiation state machine that drives them.
 *
 * Role convention: the peer that *joins* an existing room is the initiator for
 * every peer already present. The initiator creates the DataChannel and sends
 * the offer; the responder answers. That asymmetry is what prevents offer glare
 * without a full perfect-negotiation implementation.
 */

import eventBus from '../eventBus';
import { config } from '../../config';
import { BUS } from '../../constants/events';
import { getIceServers } from './iceServers';

/** ICE states treated as terminal for a peer connection. */
const FAILED_ICE_STATES = new Set(['disconnected', 'failed']);

/**
 * @typedef {object} PeerConnectionDeps
 * @property {import('./peerRegistry').default} peerRegistry
 * @property {import('./dataChannelHub').default} dataChannelHub
 * @property {() => MediaStream|null} getLocalStream
 * @property {(remoteId: string) => void} onScreenShareCatchUp Swaps in the screen track if a share is live.
 * @property {(remoteId: string) => void} onConnectionFailed Teardown callback for terminal ICE states.
 */

/**
 * Create, register and wire an RTCPeerConnection for one remote peer.
 *
 * @param {object} args
 * @param {string} args.remoteId Socket id of the remote peer.
 * @param {boolean} args.isInitiator Whether this side creates the offer and DataChannel.
 * @param {PeerConnectionDeps} args.deps
 * @returns {RTCPeerConnection} The registered connection.
 */
export function createPeerConnection({ remoteId, isInitiator, deps }) {
  const pc = new RTCPeerConnection({ iceServers: getIceServers() });
  deps.peerRegistry.setConnection(remoteId, pc);

  attachLocalTracks(pc, remoteId, deps);
  deps.onScreenShareCatchUp(remoteId);
  attachDataChannel(pc, remoteId, isInitiator, deps);
  attachConnectionListeners(pc, remoteId, deps);

  return pc;
}

/**
 * Add every local track to the connection, remembering the video sender so
 * screen sharing can later swap it.
 *
 * @param {RTCPeerConnection} pc
 * @param {string} remoteId
 * @param {PeerConnectionDeps} deps
 * @returns {void}
 */
function attachLocalTracks(pc, remoteId, deps) {
  const localStream = deps.getLocalStream();
  if (!localStream) return;

  for (const track of localStream.getTracks()) {
    const sender = pc.addTrack(track, localStream);
    if (track.kind === 'video') deps.peerRegistry.setVideoSender(remoteId, sender);
  }
}

/**
 * Establish the DataChannel from whichever side owns it.
 *
 * @param {RTCPeerConnection} pc
 * @param {string} remoteId
 * @param {boolean} isInitiator
 * @param {PeerConnectionDeps} deps
 * @returns {void}
 */
function attachDataChannel(pc, remoteId, isInitiator, deps) {
  if (isInitiator) {
    deps.dataChannelHub.attach(pc.createDataChannel(config.webrtc.dataChannelLabel), remoteId);
    return;
  }

  pc.ondatachannel = (event) => deps.dataChannelHub.attach(event.channel, remoteId);
}

/**
 * Publish ICE candidates, inbound tracks and connection failures onto the bus.
 *
 * @param {RTCPeerConnection} pc
 * @param {string} remoteId
 * @param {PeerConnectionDeps} deps
 * @returns {void}
 */
function attachConnectionListeners(pc, remoteId, deps) {
  // Trickle ICE: ship each candidate as it is discovered rather than waiting
  // for gathering to finish, which cuts seconds off call setup.
  pc.onicecandidate = (event) => {
    if (!event.candidate) return;
    eventBus.emit(BUS.SIGNAL_SEND_ICE_CANDIDATE, { to: remoteId, candidate: event.candidate });
  };

  pc.ontrack = (event) => {
    eventBus.emit(BUS.MEDIA_REMOTE_TRACK_ADDED, {
      socketId: remoteId,
      streams: event.streams,
      track: event.track
    });
  };

  pc.oniceconnectionstatechange = () => {
    if (!FAILED_ICE_STATES.has(pc.iceConnectionState)) return;
    deps.onConnectionFailed(remoteId);
  };
}
