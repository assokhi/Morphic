# sLime — WebRTC 1:1 Learning

A step-by-step guide to building a video conferencing app from scratch.

## Quick Start

```bash
npm run install:all
npm run dev
```

Opens:
- Client: http://localhost:3000
- Signalling: ws://localhost:8080

## Project Structure

```
client/                  # Next.js frontend
├── app/
│   ├── page.tsx          # Home (room selector)
│   ├── room/[roomId]/    # Video call UI — stages live here
│   └── layout.tsx        # Root layout
└── lib/
    └── types.ts          # Signalling message types

server/                  # Node.js signalling server
├── signalling.ts         # WebSocket relay server
└── turn-credentials.ts   # HMAC TURN credential minting (stage 4)

STAGES.md                # Detailed walkthrough for each stage
```

## What You Need to Do

**Read [`STAGES.md`](STAGES.md) first** — it walks you through 5 stages of building, with exact locations and TODOs.

Each stage:
1. Builds on the previous one
2. Teaches one core WebRTC concept
3. Has a test checklist
4. Includes gotchas to watch for

## Stages at a Glance

| Stage | What | Where |
|-------|------|-------|
| 0 | Local camera (getUserMedia) | `client/app/room/[roomId]/page.tsx` ✅ |
| 1 | Signalling (WebSocket relay) | `client/app/room/[roomId]/page.tsx` |
| 2 | Loopback (two PCs in one tab) | `client/app/room/[roomId]/page.tsx` |
| 3 | Real connection (two tabs) | `client/app/room/[roomId]/page.tsx` |
| 4 | STUN + TURN (real networks) | `client/app/room/[roomId]/page.tsx` + `server/` |
| 5 | UI Polish (mute, hangup, state) | `client/app/room/[roomId]/page.tsx` |

## Development Tips

- **Chrome DevTools**: Use `chrome://webrtc-internals` to see connection state
- **Two tabs**: Open the same room in two tabs to test
- **Mobile**: Use ngrok or expose your local IP to test on real devices
- **Logs**: Check browser console and terminal for signalling server logs

## What's Already Set Up

✅ Next.js frontend scaffold
✅ WebSocket signalling server
✅ Room management on server
✅ Type definitions for messages
✅ Stage 0 — local camera (`client/app/room/[roomId]/page.tsx`)

❌ Your job: implement stages 1-5

## Next Steps

1. Open `STAGES.md`
2. Continue with **Stage 1** — wire up signalling
3. Move through stages in order
4. Test each stage before moving to the next

Good luck!
