/**
 * useMeeting — React's view of room membership and remote media.
 *
 * Holds no WebRTC logic. It mirrors bus events into component state and turns
 * user actions back into bus intents, so the meeting UI stays a pure function
 * of this state.
 *
 * @typedef {import('../types').PeerInfo} PeerInfo
 */

import { useState, useCallback } from 'react';
import eventBus from '../core/eventBus';
import { config } from '../config';
import { BUS } from '../constants/events';
import { useBusSubscriptions } from './useBusSubscriptions';
import { useSessionRuntime } from './useSessionRuntime';

/**
 * Remove one entry from a Map held in state, without mutating the original.
 *
 * @template K, V
 * @param {Map<K, V>} source
 * @param {K} key
 * @returns {Map<K, V>}
 */
function withoutKey(source, key) {
  const next = new Map(source);
  next.delete(key);
  return next;
}

/**
 * @returns {{
 *   inMeeting: boolean,
 *   roomId: string,
 *   peers: PeerInfo[],
 *   remoteStreams: Map<string, MediaStream>,
 *   isMicOn: boolean,
 *   isCamOn: boolean,
 *   roomFull: boolean,
 *   joinRoom: (roomId: string, displayName: string) => void,
 *   leaveRoom: () => void,
 *   toggleMic: () => void,
 *   toggleCam: () => void
 * }}
 */
export function useMeeting() {
  const [inMeeting, setInMeeting] = useState(false);
  const [roomId, setRoomId] = useState('');
  /** @type {[PeerInfo[], Function]} */
  const [peers, setPeers] = useState([]);
  /** socketId -> that peer's inbound MediaStream. */
  const [remoteStreams, setRemoteStreams] = useState(new Map());
  const [isMicOn, setIsMicOn] = useState(true);
  const [isCamOn, setIsCamOn] = useState(true);
  const [roomFull, setRoomFull] = useState(false);

  useSessionRuntime();

  useBusSubscriptions(() => [
    [BUS.ROOM_JOINED, ({ roomId: joinedRoomId, peers: existingPeers }) => {
      setRoomId(joinedRoomId);
      setPeers(existingPeers);
      setInMeeting(true);
      setRoomFull(false);
    }],

    [BUS.ROOM_FULL, () => {
      setRoomFull(true);
      // Auto-dismiss so the join screen returns to a usable state on its own.
      setTimeout(() => setRoomFull(false), config.ui.roomFullNoticeMs);
    }],

    [BUS.PEER_JOINED, ({ socketId, displayName }) => {
      setPeers((prev) =>
        prev.some((peer) => peer.socketId === socketId)
          ? prev
          : [...prev, { socketId, displayName }]
      );
    }],

    [BUS.PEER_LEFT, ({ socketId }) => {
      setPeers((prev) => prev.filter((peer) => peer.socketId !== socketId));
      setRemoteStreams((prev) => withoutKey(prev, socketId));
    }],

    [BUS.MEDIA_REMOTE_TRACK_ADDED, ({ socketId, streams }) => {
      // Audio and video arrive as separate ontrack events sharing one stream,
      // so setting the same stream twice is expected and harmless.
      const stream = streams?.[0];
      if (!stream) return;

      setRemoteStreams((prev) => new Map(prev).set(socketId, stream));
    }],

    [BUS.MEDIA_REMOTE_TRACK_REMOVED, ({ socketId }) => {
      setRemoteStreams((prev) => withoutKey(prev, socketId));
    }],

    [BUS.MEDIA_MIC_TOGGLED, ({ enabled }) => setIsMicOn(enabled)],
    [BUS.MEDIA_CAMERA_TOGGLED, ({ enabled }) => setIsCamOn(enabled)]
  ]);

  const joinRoom = useCallback((id, displayName) => {
    eventBus.emit(BUS.ROOM_JOIN, { roomId: id, displayName });
  }, []);

  const leaveRoom = useCallback(() => {
    // WebRTCManager tears down peers, then forwards room:leave to the server.
    eventBus.emit(BUS.UI_LEAVE);

    setInMeeting(false);
    setRoomId('');
    setPeers([]);
    setRemoteStreams(new Map());
    setIsMicOn(true);
    setIsCamOn(true);
  }, []);

  const toggleMic = useCallback(() => eventBus.emit(BUS.UI_TOGGLE_MIC), []);
  const toggleCam = useCallback(() => eventBus.emit(BUS.UI_TOGGLE_CAMERA), []);

  return {
    inMeeting, roomId, peers, remoteStreams,
    isMicOn, isCamOn, roomFull,
    joinRoom, leaveRoom, toggleMic, toggleCam
  };
}
