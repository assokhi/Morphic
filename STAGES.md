# sLime — WebRTC Learning Path

A 1:1 video conferencing application built stage-by-stage to understand WebRTC from the ground up.

## Your Setup

- **Frontend**: Next.js + React, TypeScript (`client/`)
- **Signalling Server**: Node.js + WebSocket (`ws`, TypeScript, `server/signalling.ts`)
- **Browser**: Chrome/Firefox (check `chrome://webrtc-internals` during testing)

## Running

```bash
npm run install:all
npm run dev
```

This starts:
- Next.js on `http://localhost:3000` (from `client/`)
- Signalling server on `ws://localhost:8080` (from `server/`)

---

## STAGE 0: Local Media (getUserMedia)

**Goal**: See your own camera without any networking.

**Location**: `client/app/room/[roomId]/page.tsx` ✅ implemented

**What it does**:
1. Calls `navigator.mediaDevices.getUserMedia({audio: true, video: {...}})`
2. Attaches the returned stream to `localVideo.srcObject`
3. Stores it in `localStream` for later cleanup
4. Handles errors: permission denied, no camera, device busy, etc.
5. Stops tracks on `beforeunload` so the camera light turns off

**Key things to learn**:
- `<video muted autoPlay>` for local preview (why muted?)
- `srcObject` vs `src` attribute
- Permission prompts in the browser
- `navigator.permissions.query()` to check camera status
- What happens when another app holds the camera

**Test**:
- Open `http://localhost:3000`, enter a room ID, join
- See your face
- Deny camera permission — handle it gracefully
- Stop the camera and try again

**Gotchas**:
- Not muting local video causes echo (or feedback if using speakers)
- `autoPlay` alone doesn't play without `muted` — browser policy
- Mobile browsers have stricter permission models

---

## STAGE 1: Signalling (WebSocket Relay)

**Goal**: Send JSON messages between two clients via the server.

**Frontend location**: `client/app/room/[roomId]/page.tsx`

**What to do**:
1. Connect to WebSocket at `ws://localhost:8080` (or use env var)
2. On connect, send: `{type: 'join', roomId, peerId}`
3. Listen for `peer-list` response — this tells you who else is in the room
4. Listen for `peer-joined` when someone else joins
5. Implement echo test: send `{type: 'ping'}` periodically, listen for `{type: 'pong'}`

**Server side** (`server/signalling.ts`):
- Already implemented for you
- Maintains rooms as `Map<roomId, Set<socket>>`
- Relays offer/answer/ice-candidate to target peer

**Key things to learn**:
- WebSocket connection lifecycle (open, message, close, error)
- Room management (who is in this room?)
- The signalling server is **stateless about the call** — just a message bus
- Peer identification (UUID vs user ID vs connection ID)

**Test**:
- Open two tabs to the same room
- Watch console for join/peer-list messages
- Send ping/pong periodically
- Close one tab — see peer-left on the other

**Gotchas**:
- WebSocket may drop during development (hot reload)
- Message ordering is guaranteed (TCP), but you need to handle reconnect
- If you send before the connection is open, it fails silently — add a queue

---

## STAGE 2: Loopback (Two RTCPeerConnections, Same Tab)

**Goal**: Establish a 1:1 connection **without the network** — both peers in one browser tab.

**Location**: `client/app/room/[roomId]/page.tsx`

**What to do**:
1. Create two `RTCPeerConnection` objects: `pcLocal` and `pcRemote`
2. Add local stream's tracks to `pcLocal`: `pcLocal.addTrack(track, localStream)`
3. `pcLocal`: 
   - `createOffer()`
   - `setLocalDescription(offer)`
   - Wire `onicecandidate` → `pcRemote.addIceCandidate(candidate)`
4. `pcRemote`:
   - Receive the offer from pcLocal
   - `setRemoteDescription(offer)`
   - `createAnswer()`
   - `setLocalDescription(answer)`
   - Send answer back to pcLocal
5. `pcLocal`: `setRemoteDescription(answer)`
6. Listen to `ontrack` on `pcRemote` to receive the remote stream

**Key things to learn**:
- The exact offer/answer handshake
- ICE candidates and how they're gathered
- Why you need both local and remote descriptions
- `ontrack` vs `addTrack` directionality
- Connection state progression: `new` → `connecting` → `connected` → `completed`

**Test**:
- No network involved yet, so this works offline
- Open Chrome DevTools → Application → **chrome://webrtc-internals**
- You should see two peer connections, one transmitting to the other
- Video should flow from local to remote

**Gotchas**:
- Don't call `createOffer()` before `addTrack()` — the offer won't include your audio/video
- Order matters: you must `setLocalDescription` before you can call `createAnswer` on the other side
- ICE candidates can arrive before the remote description exists — queue them

---

## STAGE 3: Across WebSocket (Two Tabs / Two Devices)

**Goal**: Replace the in-tab loopback with real network messages via signalling.

**Location**: `client/app/room/[roomId]/page.tsx`

**What to do**:
1. Remove the hardcoded loopback logic from Stage 2
2. When WebSocket connects and receives `peer-list`, check if there are other peers
3. If you're the first to join, wait for the second peer to send an offer
4. Implement the **perfect negotiation pattern**:
   - Determine polite vs impolite peer (e.g., based on sorted peerId)
   - Polite peer: handles glare by rejecting its own offer if remote offer arrives
   - Impolite peer: always keeps its offer
5. Send offer/answer/candidates over WebSocket:
   - `pcLocal.onnegotiationneeded → createOffer() → send offer`
   - Listen for remote offer/answer/candidates and apply them
6. Queue ICE candidates that arrive before `setRemoteDescription`

**Key things to learn**:
- **Glare**: both peers call `createOffer()` at the same time — both offers race across the network
- Perfect negotiation pattern (MDN has a good reference)
- Polite/impolite semantics
- Candidate queueing

**Test**:
- Open two browser tabs to the same room
- Watch the connection establish in `chrome://webrtc-internals`
- Video should flow both ways
- Mute one side's camera — the other side still receives (but black screen)
- Simulate network loss: DevTools → Network → throttle to "offline" → reconnect

**Gotchas**:
- Glare is real and will happen if both peers join at exactly the same time
- The signalling server doesn't prevent it — the clients must
- Candidate arrival order is non-deterministic — don't assume they arrive after the offer
- `onnegotiationneeded` can fire multiple times; don't send multiple offers
- Hot-reloading your code mid-call will drop the connection

---

## STAGE 4: Real Networks (STUN + TURN)

**Goal**: Make calls work across the internet, not just same LAN.

**What to do**:
1. Add STUN server configuration:
   ```javascript
   new RTCPeerConnection({
     iceServers: [
       { urls: 'stun:stun.l.google.com:19302' }
     ]
   })
   ```
2. Set up a TURN server (or use a free managed one for testing)
3. Implement credential minting on your signalling server:
   - Generate ephemeral username: `<expiry_timestamp>:<userid>`
   - Generate password: `base64(hmac_sha1(secret, username))`
   - Send credentials to client in ICE servers config
4. Test locally with `iceTransportPolicy: 'relay'` to force TURN usage

**Key things to learn**:
- STUN: discovers your public IP (srflx candidates)
- TURN: relays media if direct connection fails (relay candidates)
- Candidate types in `chrome://webrtc-internals`: `host` vs `srflx` vs `relay`
- HMAC-based ephemeral credentials (what you studied!)
- Why TURN costs bandwidth and how to optimize it

**Test**:
1. Start on same LAN (should work with STUN alone)
2. Enable TURN, force relay-only:
   - Watch candidates in webrtc-internals — should see relay candidate selected
   - Verify connection still works
3. Test on different networks (mobile data + wifi)

**Gotchas**:
- TURN costs bandwidth (relayed through your server)
- Free TURN servers (coturn public) get abused; use whitelisting or auth
- Credentials expire; refresh them periodically if call is long
- Some relay providers rate-limit; have a fallback

---

## STAGE 5: Polish (UI + Error Handling)

**Goal**: Make it feel like a real application.

**What to do**:
1. **Mute/Unmute**:
   - `track.enabled = false` (pauses stream, peer still sends, just black/silent)
   - vs `removeTrack()` (removes from peer connection — takes time to renegotiate)
   - Use `.enabled` for UI responsiveness
2. **Connection State UI**:
   - Monitor `oniceconnectionstatechange`: `new` → `checking` → `connected` → `completed` / `failed`
   - Show connection status to user (red: checking, green: connected, gray: disconnected)
3. **Hangup**:
   - Call `track.stop()` on every track (releases camera/mic)
   - Call `pc.close()`
   - Send `{type: 'hangup'}` over signalling
   - Clear `video.srcObject`
   - Navigate back to home

**Key things to learn**:
- `.enabled` for soft mute vs hard disconnect
- State machine: what states are transient vs stable?
- Resource cleanup (forgetting `track.stop()` leaves camera light on)
- Renegotiation: when does the call need to restart?

**Test**:
- Call between two tabs
- Mute — video should freeze on peer's side
- Unmute — video resumes
- Stop video — peer sees black
- Hang up — connection closes, camera/mic released
- Check Task Manager — no orphaned browser processes holding camera

**Gotchas**:
- `iceconnectionstatechange` is NOT the same as `connectionstatechange`
- State can bounce: `connected` → `disconnected` → `connected` (ICE restart)
- If you forget `track.stop()`, the camera stays active even after closing the tab
- Some browsers fire state events in a different order

---

## STAGE 6+: Beyond 1:1 (Future)

Once 1:1 is solid, you can move to:

- **Simulcast**: send multiple quality layers from your camera, let server choose which to relay
- **SFU**: add a media server (mediasoup) in the middle; each client connects to it instead of each other
- **Recording**: subscribe to the server's stream and save to disk
- **Stats monitoring**: read `pc.getStats()` to monitor bandwidth, packet loss, RTT
- **Audio mixing**: capture audio from multiple peers and mix locally (requires AudioContext)

---

## Debugging Tools

- **Chrome**: `chrome://webrtc-internals` — see all peer connections, candidates, stats
- **Firefox**: about:webrtc
- **Network tab**: filter by `ws://` to see signalling messages
- **Console**: add `console.log()` in every offer/answer/candidate handler
- **State machine diagram**: draw it on paper before coding

---

## Common Bugs (and How to Spot Them)

| Symptom | Likely Cause |
|---|---|
| Black video on both sides | `getUserMedia` failed or stream not attached |
| Black video on one side | That peer's `addTrack` didn't happen before offer |
| No connection at all | Offer/answer not being sent, or candidate queueing broken |
| Connection works 1st time, fails on 2nd join | WebSocket not reconnecting, or peer ID reused |
| Choppy/delayed video | TURN server overloaded, or codec mismatch |
| Sudden disconnection mid-call | Network change (wifi → mobile data), ICE restart needed |
| Camera stays on after hangup | Forgot `track.stop()` |

---

Good luck! The theory you've learned is solid — now you'll see how it works in practice.
