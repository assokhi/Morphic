<p align="center">
  <img src="assets/logo.png" width="500" alt="sLime Logo">
</p>

<h1 align="center">sLime Meet</h1>
<p align="center"><strong>Scalable Live Interaction Media — Browser-Based Video Meetings</strong></p>

<p align="center">
  <img src="https://img.shields.io/badge/Protocol-WebRTC-f97316?style=plastic&logo=webrtc&logoColor=white">
  <img src="https://img.shields.io/badge/Server-Node.js-3b82f6?style=plastic&logo=node.js&logoColor=white">
  <img src="https://img.shields.io/badge/Frontend-React-61dafb?style=plastic&logo=react&logoColor=white">
  <img src="https://img.shields.io/badge/Build-Vite-646cff?style=plastic&logo=vite&logoColor=white">
  <img src="https://img.shields.io/badge/Version-1.0_MVP-22c55e?style=plastic">
</p>

---

## Quick Start

```bash
# Install all dependencies (server + client)
npm install

# Build the React frontend
npm run build

# Start the production server
npm start
```

Open **http://localhost:3000** in your browser.

### Development Mode

```bash
# Run server + Vite dev server with hot reload
npm run dev
```

Vite dev server runs on `http://localhost:5173` with auto-proxy to the signaling server.

---

## How to Use

1. Open the app in your browser. Allow camera/microphone access when prompted.
2. **Create a room** — click "Create New Room" to generate a random room code.
3. **Join a room** — enter the room code in a second browser tab/window and click "Join".
4. Up to **4 participants** can join the same room (Mesh topology limit).

> **Tip:** To test locally, open two tabs to `http://localhost:3000` and join the same room code.

---

## Project Structure

```
sLime/
├── .env.example                   # every tunable setting, documented
├── server/                        # Node.js signaling server (CommonJS)
│   ├── index.js                   # composition root: build graph, listen
│   ├── config/index.js            # ONLY place process.env is read
│   ├── http/createHttpApp.js      # static client + /healthz
│   ├── rooms/roomManager.js       # in-memory room registry
│   ├── signaling/
│   │   ├── index.js               # attaches handler groups per connection
│   │   ├── events.js              # wire protocol event names
│   │   ├── validators.js          # trust boundary for socket payloads
│   │   ├── roomHandlers.js        # join / leave / disconnect
│   │   ├── signalHandlers.js      # offer / answer / ICE relay
│   │   └── signaling.test.js      # end-to-end protocol tests
│   ├── utils/logger.js            # leveled logging
│   └── types.js                   # JSDoc typedefs
└── client/src/                    # React + Vite frontend (ESM)
    ├── main.jsx                   # React entry point
    ├── App.jsx                    # two-state router: join ↔ meeting
    ├── config/index.js            # ONLY place import.meta.env is read
    ├── constants/events.js        # wire + bus event contract
    ├── types/index.js             # JSDoc typedefs
    ├── core/
    │   ├── eventBus.js            # pub/sub spine
    │   ├── pluginManager.js       # plugin registration
    │   ├── signaling/
    │   │   └── signalingClient.js # ONLY module that knows Socket.IO
    │   └── webrtc/
    │       ├── index.js           # singleton export
    │       ├── webrtcManager.js   # negotiation state machine
    │       ├── peerConnectionFactory.js  # builds one wired RTCPeerConnection
    │       ├── peerRegistry.js    # per-peer bookkeeping
    │       ├── mediaController.js # getUserMedia + track toggles
    │       ├── screenShareController.js  # getDisplayMedia + replaceTrack
    │       └── dataChannelHub.js  # P2P messaging transport
    ├── hooks/                     # one hook per concern + barrel
    │   ├── useBusSubscriptions.js # EventBus ↔ React lifecycle bridge
    │   ├── useSessionRuntime.js   # boots signaling + plugins
    │   ├── useMeeting.js  useLocalStream.js  useScreenShare.js
    │   └── useChat.js     useEmoji.js
    ├── plugins/
    │   ├── index.js               # the registered plugin list
    │   ├── createDataChannelPlugin.js  # factory shared by chat + emoji
    │   └── chatPlugin.js  emojiPlugin.js  screenSharePlugin.js
    ├── components/                # presentational only — props in, JSX out
    └── styles/                    # component-scoped CSS
```

---

## Architecture

### The three roles

| Role | Who | What it carries |
|------|-----|-----------------|
| **Signaling** | Socket.IO server | Room admission, and SDP/ICE relay between peers |
| **NAT traversal** | STUN (and TURN, if configured) | How to reach a peer across NAT/firewalls |
| **Media** | Browser ↔ browser, direct | Audio, video, screen share, chat, reactions |

The server is a **mediator, not a middleman**. It hands two browsers each other's
connection details and then steps out of the way — it never sees a media packet,
a chat message, or an emoji. That is why there is no cloud media infrastructure
to run or pay for.

### Connection sequence

```
Person A                     Server                      Person B
   │                            │                            │
   ├── room:join ──────────────▶│                            │
   │◀── room:joined (peers:[]) ─┤                            │
   │                            │◀───────────── room:join ───┤
   │◀── peer:joined ────────────┤── room:joined (peers:[A]) ▶│
   │                            │                            │
   │◀── signal:offer ───────────┼───── signal:offer ─────────┤   (B initiates)
   ├── signal:answer ──────────▶│───── signal:answer ───────▶│
   │◀── signal:ice-candidate ───┼── signal:ice-candidate ───▶│   (trickled)
   │                            │                            │
   │═══════════ media + data flow directly (P2P) ═══════════ │
```

**Initiator rule:** the peer that *joins* offers to everyone already in the room.
That asymmetry is what prevents offer glare without a full perfect-negotiation
implementation.

### Topology: 4-peer mesh, not 1-to-1

Every participant holds an `RTCPeerConnection` to every other participant, so a
room of N people means N-1 connections each and N-1 encoded uploads. Upload
bandwidth is the binding constraint, which is why `MAX_ROOM_SIZE` is 4. Going
beyond that needs an SFU (V3), not a bigger number.

### Module wiring

No module imports another module's functions — everything meets on the EventBus.
Swapping the transport, or deleting a feature, touches one file.

```
EventBus (pub/sub spine)
  ├── SignalingClient      Socket.IO ↔ bus (the only Socket.IO-aware module)
  ├── WebRTCManager        negotiation state machine
  │     ├── MediaController        camera / mic
  │     ├── ScreenShareController  display capture
  │     ├── DataChannelHub         P2P messaging
  │     └── PeerRegistry           per-peer bookkeeping
  ├── PluginManager        chat · emoji · screen-share notices
  └── React hooks          mirror bus events into component state
```

### Adding a plugin

A plugin is `{ name, init(eventBus), destroy(eventBus) }`. Register it by adding
it to `defaultPlugins` in `client/src/plugins/index.js`:

```js
// client/src/plugins/myFeature.js
import { BUS } from '../constants/events';

export default {
  name: 'myFeature',
  init(eventBus) {
    this._unsubs = [
      eventBus.on(BUS.DATACHANNEL_MESSAGE, (data) => { /* ... */ })
    ];
  },
  destroy() {
    this._unsubs?.forEach((unsubscribe) => unsubscribe());
  }
};
```

For a feature that just relays a new message type peer-to-peer, use the
`createDataChannelPlugin` factory instead — chat and emoji are each ~20 lines
on top of it.

---

## Configuration

All settings live in `.env.example`; copy it to `.env` and edit. Nothing else in
the codebase reads the environment directly.

Server vars are read at process start. Client vars are prefixed `VITE_` and
inlined **at build time** — rebuild after changing them, and never put a secret
in one.

### STUN and TURN

STUN is configured by default (Google's public servers) and is enough for the
~80-90% of networks where a direct path exists. **TURN is not configured.**
Behind symmetric NAT or a restrictive corporate firewall, those users will join
the room and then see and hear nobody. Set `VITE_TURN_URLS` with short-lived,
per-session credentials to cover them.

---

## Testing

```bash
npm test
```

Runs the end-to-end signaling suite (`node:test`, no framework to install)
against a real server over real Socket.IO connections: roster correctness,
relay addressing, payload validation, room limits, and departure notices.


---

## Version Roadmap

| Version | Scope |
|---------|-------|
| **V1** (current) | P2P Mesh calls (≤4 users), signaling, basic UI |
| **V2** | Screen share, text chat, emoji reactions (plugins) |
| **V3** | SFU (Mediasoup), Simulcast, lobby, admin controls |
| **V4** | SFU cascading, Kubernetes, geo-routing, WebTransport |

---

## License

MIT