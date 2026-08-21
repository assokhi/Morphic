import { useState, useEffect } from 'react';
import { useLocalStream, useMeeting, useScreenShare, useChat, useEmoji, useRoomUrl } from './hooks';
import { config } from './config';
import JoinScreen from './components/JoinScreen';
import MeetScreen from './components/MeetScreen';

/**
 * App — the two-state router for the whole client.
 *
 * There are exactly two screens: pre-join (device preview + room entry) and
 * in-meeting. `meeting.inMeeting` flips between them; everything else is state
 * supplied by the hooks, which in turn mirror the EventBus.
 *
 * @returns {JSX.Element}
 */
export default function App() {
  const { localStream, mediaError, acquire } = useLocalStream();
  const meeting = useMeeting();
  const screenShare = useScreenShare();
  const chat = useChat();
  const emoji = useEmoji();
  const [displayName, setDisplayName] = useState(config.ui.defaultDisplayName);

  // Mirrors the joined room into the URL and drives Back/Forward. It reuses the
  // join/leave functions below rather than owning any room logic of its own.
  const initialRoomId = useRoomUrl({
    inMeeting: meeting.inMeeting,
    roomId: meeting.roomId,
    onEnterRoom: (roomId) => meeting.joinRoom(roomId, displayName),
    onExitRoom: meeting.leaveRoom
  });

  // The deep-linked room code seeds the join form for the first attempt only.
  // Once consumed it is cleared, so returning to the join screen after leaving
  // does not resurrect a room the user has already left.
  const [roomCodePrefill, setRoomCodePrefill] = useState(initialRoomId ?? '');

  // Request camera/mic once on mount. The prompt has to precede the join screen
  // so the user can see their own preview before entering a room.
  useEffect(() => {
    acquire();
  }, [acquire]);

  /**
   * Remember the chosen name (chat and reactions are labelled with it) and ask
   * the signaling server for admission.
   *
   * @param {string} roomId
   * @param {string} name
   * @returns {void}
   */
  const handleJoin = (roomId, name) => {
    setDisplayName(name);
    setRoomCodePrefill('');
    meeting.joinRoom(roomId, name);
  };

  if (!meeting.inMeeting) {
    return (
      <JoinScreen
        localStream={localStream}
        mediaError={mediaError}
        roomFull={meeting.roomFull}
        initialRoomCode={roomCodePrefill}
        onJoin={handleJoin}
      />
    );
  }

  return (
    <MeetScreen
      localStream={localStream}
      roomId={meeting.roomId}
      peers={meeting.peers}
      remoteStreams={meeting.remoteStreams}
      isMicOn={meeting.isMicOn}
      isCamOn={meeting.isCamOn}
      onToggleMic={meeting.toggleMic}
      onToggleCam={meeting.toggleCam}
      onLeave={meeting.leaveRoom}
      isSharing={screenShare.isSharing}
      onToggleScreenShare={screenShare.toggleScreenShare}
      chat={chat}
      emoji={emoji}
      displayName={displayName}
    />
  );
}
