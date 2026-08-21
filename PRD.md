# sLime Meet — Product Requirements & Technical Architecture

**Document status:** Draft v1.0
**Date:** 2026-08-22
**Scope:** Full-system plan to take sLime Meet from a 4-person mesh demo to a
horizontally-scalable, SFU-backed, multi-tenant video conferencing platform.

---

## Table of Contents

- [Part 0 — Diagnosis: current state of the repository](#part-0--diagnosis)
- [Part 1 — Target architecture](#part-1--target-architecture)
- [Part 2 — Data & backend layer](#part-2--data--backend-layer)
- [Part 3 — Media plane: SFU, simulcast, SVC](#part-3--media-plane)
- [Part 4 — Testing strategy](#part-4--testing-strategy)
- [Part 5 — Platform, containers, Kubernetes, autoscaling](#part-5--platform)
- [Part 6 — Phased delivery plan (P0…P5)](#part-6--phased-delivery-plan)
- [Part 7 — Risk register](#part-7--risk-register)

---

<a id="part-0--diagnosis"></a>
## Part 0 — Diagnosis: current state of the repository

### 0.1 What exists

`sLime Meet` is a ~2,800 LOC full-mesh WebRTC conferencing app.

| Layer | Technology | Assessment |
|---|---|---|
| Client | Vite 5 + React 18, **plain JSX (no TypeScript)** | Clean, well-documented |
| Client architecture | Custom `EventBus` + `PluginManager` | Genuinely good decoupling |
| WebRTC core | `WebRTCManager` → `PeerRegistry` / `MediaController` / `ScreenShareController` / `DataChannelHub` | Correct separation of concerns |
| Signaling | Node.js **CommonJS**, Express 4, Socket.IO 4.8 | Small and readable |
| Room state | Two in-process `Map`s in `RoomManager` | **Single point of failure; blocks all scaling** |
| Persistence | None | — |
| Auth | None | — |
| Tests | Server: 11 passing (`node --test`, 1.2s). Client: 1 file, **no runner installed** | Server foundation is real |
| Infra | No Dockerfile, no compose, no K8s, no CI, no IaC | Greenfield |

**The architecture is not the problem.** The `EventBus`/plugin seam and the
`RoomManager` class boundary are exactly the right places to cut for the work
below — the docstring on `RoomManager` already anticipates a Redis swap. What is
missing are entire layers, not quality.

### 0.2 Confirmed defects

Verified by reading the code and running the test suite.

#### Security — P0

| ID | Finding | Location |
|---|---|---|
| **S-1** | **Cross-room signaling injection.** The relay forwards to any `to` socket id without verifying it shares a room with the sender. Any connected client can push unsolicited offers/ICE at any other client on the server. | `server/signaling/signalHandlers.js:36` |
| **S-2** | **No authentication of any kind.** Knowing a room code is the only credential. | `server/signaling/roomHandlers.js` |
| **S-3** | **`CORS_ORIGINS` defaults to `*`.** | `server/config/index.js` |
| **S-4** | **No rate limiting** on joins, room creation, signaling frames, or DataChannel messages. | — |
| **S-5** | **Room IDs are silently truncated to 50 chars**, not validated. Any string passes — including path traversal sequences, control characters, and unicode homoglyphs. Two distinct codes can collide after truncation. | `server/signaling/validators.js` |
| **S-6** | **TURN credentials would ship in the client bundle** as build-time `VITE_TURN_*` vars — plaintext, long-lived, scrapeable. | `client/src/config/index.js` |

#### Correctness — P0/P1

| ID | Finding | Location |
|---|---|---|
| **C-1** | **`disconnected` treated as fatal.** `FAILED_ICE_STATES` includes `disconnected`, which is a *transient* state that routinely self-heals. A brief WiFi blip permanently destroys the peer connection. No ICE restart exists. | `client/src/core/webrtc/peerConnectionFactory.js:19` |
| **C-2** | **No ICE candidate queueing.** Candidates that arrive before `setRemoteDescription` throw inside `addIceCandidate`, are caught, logged, and dropped forever. Non-deterministic connection failures under load. | `client/src/core/webrtc/webrtcManager.js:189` |
| **C-3** | **`onnegotiationneeded` is never wired.** Any track added after the initial handshake never renegotiates. Blocks: separate screen-share track, camera device switching, audio-only→video upgrade. | `client/src/core/webrtc/peerConnectionFactory.js` |
| **C-4** | **Join-before-camera race.** `attachLocalTracks` returns silently when the local stream is not yet ready, producing a peer connection with zero tracks and — because of C-3 — no recovery path. | `client/src/core/webrtc/peerConnectionFactory.js:62` |
| **C-5** | **Socket reconnect is a dead end.** Socket.IO reconnects with a *new* `socket.id`; nothing re-sends `room:join`. Peers already received `peer:left`. The call is unrecoverable without a page refresh. | `client/src/core/signaling/signalingClient.js` |
| **C-6** | **No perfect negotiation.** Glare is avoided only by the joiner-is-always-initiator convention, which breaks the moment C-3 is fixed. | `client/src/core/webrtc/webrtcManager.js` |
| **C-7** | **Remote mute state is never signaled.** Toggling mic/cam flips `track.enabled` locally; peers receive silence/black with no indicator. | `client/src/core/webrtc/mediaController.js` |
| **C-8** | **Screen share destroys the camera feed** — `replaceTrack()` on the single video m-line means you cannot see the presenter and their screen at once. | `client/src/core/webrtc/screenShareController.js` |

#### Repository hygiene — P0 (cheap, high leverage)

| ID | Finding |
|---|---|
| **H-1** | **Nothing is committed.** `HEAD` is `refactor: remove server and client code`; the entire working tree is untracked. One `rm -rf` from total loss. |
| **H-2** | **The documented Quick Start is broken.** `README.md` instructs `npm run build` and `npm start`; the root `package.json` defines only `dev` and `install:all`. |
| **H-3** | **`STAGES.md` and `README_SETUP.md` describe a different application** — Next.js, TypeScript, raw `ws` on port 8080, `server/signalling.ts`, `server/turn-credentials.ts`, `client/app/room/[roomId]/page.tsx`. None of these exist. The real app is Vite + JSX + Socket.IO on port 3000. |
| **H-4** | **Referenced files are missing:** `assets/logo.png` (README header image) and `.env.example` (referenced by README and assumed by both config modules). |
| **H-5** | **Client tests cannot run.** `client/src/utils/roomUrl.test.js` exists but `client/package.json` has no `test` script and no test runner dependency. |
| **H-6** | **The wire protocol is duplicated by hand** across `server/signaling/events.js` and `client/src/constants/events.js` with only a comment warning them to stay in sync. Nothing enforces it. |
| **H-7** | **`getStats()` is never called anywhere.** Zero quality telemetry. |
| **H-8** | ESLint is configured for the client only; the server is unlinted. |

### 0.3 Hard scaling ceilings in the current design

1. **4 participants.** `MAX_ROOM_SIZE=4`, enforced because full mesh requires each
   peer to encode and upload N−1 independent streams.
2. **1 server process.** Room state lives in process memory; a second replica
   would serve a disjoint, invisible set of rooms.
3. **0 recoverable failures.** No persistence means a deploy, crash, or OOM ends
   every in-flight meeting.

---
<a id="part-1--target-architecture"></a>
## Part 1 — Target architecture

### 1.1 Component map

```
                    ┌──────────────────────────────────────┐
   Browser  ────────│  CDN (Cloudflare / CloudFront)       │  static SPA bundle
                    └──────────────────────────────────────┘
       │
       │  wss:// (WebSocket only, no polling fallback)
       ▼
  ┌─────────────────────┐        ┌──────────────────┐
  │  Signaling pods     │◀──────▶│  Redis           │  roster, presence,
  │  Node + Socket.IO   │        │  (streams adapter)│  heartbeat, rate limits
  │  stateless, N pods  │        └──────────────────┘
  │  + REST API         │                 ▲
  └─────────────────────┘                 │
       │           │                      │
       │           │  ┌───────────────────┘
       │           ▼  │
       │      ┌──────────────────┐
       │      │  Postgres (Neon) │  users, rooms, meetings, chat,
       │      │  + Drizzle       │  recordings meta, audit log
       │      └──────────────────┘
       │
       │  room token (JWT)
       ▼
  ┌─────────────────────┐        ┌──────────────────┐
  │  SFU nodes          │◀──────▶│  Object storage  │  recordings
  │  LiveKit, hostNetwork│       │  (S3 / R2)       │
  │  dedicated node pool │       └──────────────────┘
  └─────────────────────┘
       ▲
       │  media (SRTP/UDP, or TURN-relayed)
       │
  ┌─────────────────────┐
  │  coturn             │  3478/5349 + relay range, TLS on 443
  └─────────────────────┘
```

### 1.2 The three planes, and why they are separated

| Plane | Traffic | Scaling model | Failure blast radius |
|---|---|---|---|
| **Control** (REST + signaling) | Small JSON, bursty at join | Stateless, HPA on socket count | A pod loss drops sockets; clients reconnect and rejoin |
| **Media** (SFU) | Multi-Mbps sustained UDP | Room-pinned, drain-not-kill | A node loss ends every call on it — cannot be autoscaled naively |
| **Data** (Postgres, Redis, S3) | Low QPS, high durability | Managed services | Redis loss = roster loss; Postgres loss = no new joins |

Today all three collapse into one Node process that also serves the SPA. Every
phase below is, in essence, prying these apart.

### 1.3 Key architectural decisions (summary)

| # | Decision | Choice | Where argued |
|---|---|---|---|
| AD-1 | Topology beyond 4 peers | **SFU**, not mesh, not MCU | §3.1 |
| AD-2 | SFU vendor | **LiveKit** — start on Cloud, migrate to self-hosted OSS at volume | §3.1, §5.6, §1.4 |
| AD-3 | Fallback if ops time is scarcer than eng time | **Cloudflare Realtime SFU** (keeps existing signaling) | §3.1 |
| AD-4 | Layer strategy | **Simulcast baseline** (Safari), VP9 K-SVC where available | §3.2 |
| AD-5 | Hot state | **Redis**, `@socket.io/redis-streams-adapter` | §2.1, §2.3 |
| AD-6 | Durable state | **Postgres on Neon** + Drizzle | §2.3 |
| AD-7 | Transport | **`transports: ['websocket']` only** — eliminates sticky sessions | §2.4 |
| AD-8 | Auth | **better-auth**, JWT verified in `io.use()` | §2.5 |
| AD-9 | TURN | **Self-hosted coturn** with HMAC ephemeral creds; Cloudflare TURN to start | §3.4 |
| AD-10 | E2EE | **Deferred.** Mesh has it free via DTLS-SRTP; an SFU destroys it | §2.8 |
| AD-11 | Orchestration | **K8s for control plane; SFU on a dedicated pool; coturn on plain VMs** | §5.2 |

### 1.4 Where the analysis conflicted — and how it resolves

The media and platform analyses reached **different conclusions on build-vs-buy**,
and the disagreement is worth preserving because it identifies the real decision
variable.

- **The media-plane case for self-hosting:** integration effort is identical
  either way, and a single LiveKit binary plus a token-minting route is about a
  week of work. On flat-rate-bandwidth providers (Hetzner, OVH), infrastructure at
  100 concurrent costs ~$70–140/mo against ~$360+ for Cloud.
- **The platform case for Cloud:** that comparison holds *only* on
  flat-rate bandwidth. At AWS/GCP list egress of $0.09/GB, egress **alone**
  ($0.00236/participant-minute) is roughly **5× LiveKit Cloud's all-in price**.
  Charge a half-FTE SRE (~$8k/mo loaded) against self-hosting and break-even sits
  near **40–60M participant-minutes/month (~4,000–6,000 sustained concurrent)**.

**Resolution:** both are right about different inputs, and neither changes the
vendor. The decision variable is **where you host, not whether you self-host**.

1. **Pick LiveKit either way.** Cloud and OSS are API-identical, so this decision
   is reversible at the cost of a config change — which is precisely why it should
   not be agonized over now.
2. **Start on LiveKit Cloud** through P2. It removes an entire ops workstream
   during the phase with the largest client-side rewrite, and it is cheaper than
   self-hosting on any hyperscaler.
3. **Build the room-router and drain semantics anyway** (P3). They are the same
   abstractions either way, and without them you cannot migrate later.
4. **Migrate to self-hosted OSS when you cross ~4,000 sustained concurrent —
   and only onto flat-rate-bandwidth infrastructure.** Self-hosting media on AWS
   at list egress is economically indefensible at any scale.

### 1.5 The single most important constraint

**Media workloads do not autoscale like stateless HTTP.** A signaling pod can be
killed and replaced in seconds because clients reconnect. An SFU node holding 200
participants across 20 rooms cannot be killed at all without ending 20 meetings.
Every infrastructure decision in Part 5 follows from this: scale-*up* is a
routine HPA problem, scale-*down* is a drain problem that takes as long as the
longest call on the node.

---
<a id="part-2--data--backend-layer"></a>
## Part 2 — Data & backend layer

### 2.1 State classification

`RoomManager` is the seam — its two `Map`s become Redis, and nothing in
`roomHandlers.js` / `signalHandlers.js` changes. The class docstring already
anticipates this.

**Hot / ephemeral → Redis.** Room membership, socket→room reverse index,
presence, speaking state, knock queue. Read on every join/leave/relay, worthless
after the meeting, must be visible to every pod, and needs TTLs so a crashed
pod's rows evaporate instead of becoming ghost participants.

```
room:{roomId}:members   HASH   socketId -> JSON{userId,displayName,role,joinedAt,instanceId,muted}
room:{roomId}:meta      HASH   hostUserId, lockedAt, recordingId, meetingId, createdAt
room:{roomId}:hb        ZSET   socketId -> lastSeenEpochMs        (liveness / reaping)
room:{roomId}:speaking  ZSET   socketId -> lastAudioActivityMs    (dominant speaker)
room:{roomId}:knock     HASH   socketId -> JSON{displayName,requestedAt}
sock:{socketId}         STRING roomId, EX 90                      (self-expiring reverse index)
presence:user:{userId}  SET    socketIds                          (multi-device; SCARD>0 == online)
rooms:active            ZSET   roomId -> lastActivityMs           (reaper sweep cursor)
rl:{bucket}:{ip|userId} STRING counter, EX window                 (rate limiting)
```

Every mutation of `members` also refreshes `hb` and `sock:`. The self-expiring
`sock:` key is what makes the reverse index safe: a `SIGKILL`ed pod can never
leave a permanent stale pointer.

**Durable / relational → Postgres.** Anything a user can ask to see tomorrow, or
a regulator can ask about.

**Blob → S3 / Cloudflare R2.** Recordings, avatars, uploads. Not the DB: a 1 GB
recording as `bytea` bloats WAL, breaks logical replication throughput, makes
`pg_dump` unusable, and forfeits range-request streaming, lifecycle rules, and
CDN edge delivery. R2 specifically because egress is free and recordings are
read-heavy. Postgres stores only `storage_bucket` / `storage_key`; the API mints
5-minute presigned GETs rather than proxying bytes.

**Never persist: raw media, SDP, ICE candidates.** SDP embeds codec
fingerprints, DTLS certificate fingerprints, and host candidates; ICE candidates
leak private LAN and public IPs. Under GDPR these are personal data with zero
retention justification, at hundreds of KB per pairwise connection per join.
`validateSdpRelay` / `validateIceRelay` are already correct to treat SDP as
opaque — log only `{from, to, type, byteLength}`, never the body.

### 2.2 Postgres schema

```sql
CREATE TABLE organizations (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug          citext UNIQUE NOT NULL,
  name          text NOT NULL,
  plan          text NOT NULL DEFAULT 'free',
  created_at    timestamptz NOT NULL DEFAULT now(),
  deleted_at    timestamptz
);

CREATE TABLE users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         citext UNIQUE,                      -- NULL for guests
  email_verified_at timestamptz,
  display_name  text NOT NULL,
  avatar_key    text,                               -- S3 object key, not bytes
  is_guest      boolean NOT NULL DEFAULT false,
  created_at    timestamptz NOT NULL DEFAULT now(),
  deleted_at    timestamptz
);
CREATE INDEX users_email_idx ON users (email) WHERE deleted_at IS NULL;

CREATE TABLE org_members (
  org_id  uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role    text NOT NULL CHECK (role IN ('owner','admin','member')),
  PRIMARY KEY (org_id, user_id)
);

CREATE TABLE rooms (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id        uuid REFERENCES organizations(id) ON DELETE CASCADE,  -- NULL = personal
  code          citext UNIQUE NOT NULL,             -- the joinable short code
  name          text,
  owner_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  access_mode   text NOT NULL DEFAULT 'knock'
                CHECK (access_mode IN ('public','knock','passcode','invite','org')),
  passcode_hash text,                               -- argon2id, never plaintext
  max_participants smallint NOT NULL DEFAULT 12,
  recording_policy text NOT NULL DEFAULT 'disabled'
                CHECK (recording_policy IN ('disabled','host','auto')),
  is_persistent boolean NOT NULL DEFAULT false,     -- false = ad-hoc, reapable
  sfu_node      text,                               -- room-to-node pin (see 5.3)
  created_at    timestamptz NOT NULL DEFAULT now(),
  deleted_at    timestamptz
);
CREATE INDEX rooms_org_idx ON rooms (org_id) WHERE deleted_at IS NULL;

CREATE TABLE scheduled_meetings (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id     uuid NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  title       text NOT NULL,
  starts_at   timestamptz NOT NULL,
  ends_at     timestamptz NOT NULL,
  rrule       text,                                  -- RFC 5545 recurrence
  created_by  uuid REFERENCES users(id) ON DELETE SET NULL,
  CHECK (ends_at > starts_at)
);
CREATE INDEX scheduled_upcoming_idx ON scheduled_meetings (room_id, starts_at DESC);

CREATE TABLE meetings (                              -- one row per actual session
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id     uuid NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  scheduled_meeting_id uuid REFERENCES scheduled_meetings(id) ON DELETE SET NULL,
  started_at  timestamptz NOT NULL DEFAULT now(),
  ended_at    timestamptz,
  peak_participants smallint NOT NULL DEFAULT 0
);
CREATE INDEX meetings_room_started_idx ON meetings (room_id, started_at DESC);

CREATE TABLE meeting_participants (
  id          bigserial PRIMARY KEY,
  meeting_id  uuid NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  user_id     uuid REFERENCES users(id) ON DELETE SET NULL,
  display_name text NOT NULL,                        -- denormalized snapshot
  role        text NOT NULL DEFAULT 'participant'
              CHECK (role IN ('host','cohost','participant','viewer')),
  joined_at   timestamptz NOT NULL DEFAULT now(),
  left_at     timestamptz,
  ip_hash     bytea,                                 -- HMAC'd, never raw IP
  user_agent  text
);
CREATE INDEX mp_meeting_idx ON meeting_participants (meeting_id, joined_at);

CREATE TABLE chat_messages (
  id          bigserial PRIMARY KEY,
  meeting_id  uuid NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  sender_participant_id bigint REFERENCES meeting_participants(id) ON DELETE SET NULL,
  body        text NOT NULL CHECK (char_length(body) <= 4000),
  kind        text NOT NULL DEFAULT 'text' CHECK (kind IN ('text','emoji','system','file')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  redacted_at timestamptz
);
CREATE INDEX chat_meeting_time_idx ON chat_messages (meeting_id, created_at);

CREATE TABLE recordings (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  meeting_id  uuid NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  storage_bucket text NOT NULL,
  storage_key text NOT NULL,
  bytes       bigint,
  duration_s  integer,
  status      text NOT NULL DEFAULT 'pending'
              CHECK (status IN ('pending','processing','ready','failed','deleted')),
  consent_captured boolean NOT NULL DEFAULT false,
  expires_at  timestamptz,                           -- retention job reads this
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (storage_bucket, storage_key)
);
CREATE INDEX recordings_expiry_idx ON recordings (expires_at) WHERE status = 'ready';

CREATE TABLE audit_log (
  id          bigserial PRIMARY KEY,
  org_id      uuid REFERENCES organizations(id) ON DELETE SET NULL,
  actor_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  action      text NOT NULL,     -- room.kick, recording.start, room.lock, auth.fail
  target_type text, target_id text,
  meta        jsonb NOT NULL DEFAULT '{}',
  ip_hash     bytea,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_org_time_idx ON audit_log (org_id, created_at DESC);
```

Partition `chat_messages` and `audit_log` by month once either passes ~50M rows —
both are append-only and time-queried, the textbook case for declarative range
partitioning plus a drop-old-partition retention job.

### 2.3 Technology decisions

| Decision | Choice | Rationale | Runner-up |
|---|---|---|---|
| Postgres host | **Neon** | Branch-per-PR databases (how you avoid half-migrated state), scale-to-zero dev branches, managed PgBouncer, read replicas as a toggle | Supabase — take it only if you also take its Auth |
| Query layer | **Drizzle** | ~7 KB, emits readable SQL, no codegen daemon; schema files *are* TypeScript, so the JSX→TSX migration gets DB types for free | Kysely |
| Redis | **Upstash** → ElastiCache/Valkey when sustained | Per-command pricing fits spiky signaling; Redis protocol means no lock-in | Dragonfly (self-hosted) |
| Socket.IO adapter | **`@socket.io/redis-streams-adapter`** | Resumes after a Redis blip and enables `connectionStateRecovery` — decisive on mobile networks where sockets drop constantly mid-call | `@socket.io/redis-adapter` (drops packets during disconnects) |
| Auth | **better-auth** | Users live in your own Postgres/Drizzle schema, no per-MAU cost, orgs as a first-class plugin, plain JWT verifiable in `io.use()` with `jose` | Clerk — fastest to ship; $0.02/MAU bites exactly when you succeed |

**Rejected:** Prisma (600 KB runtime + query engine + non-SQL DSL for a codebase
whose entire data access is roster reads and append-only inserts).
PlanetScale/MySQL (loses `jsonb`, `citext`, partial indexes, `LISTEN/NOTIFY`).
CockroachDB (priced for multi-region write consistency you don't have).

> **Neon caveat.** The long-lived Express process must connect to the **direct**
> (non-pooled) endpoint with its own `pg` pool of 10–20. Transaction-mode pooling
> silently breaks `LISTEN/NOTIFY`, session `SET`, and prepared statements. Use the
> pooled endpoint only for serverless side-jobs (recording webhooks, cron).

**Migration discipline (non-negotiable):** `drizzle-kit generate` → SQL files
committed → `drizzle-kit migrate` on deploy. Forward-only and additive. Adding a
`NOT NULL` column ships as **three deploys** (nullable → backfill → constraint).
No destructive statement in the same deploy as the code that stops using the
column. CI runs the full migration chain against an empty Neon branch on every PR.

### 2.4 Multi-instance signaling

**Sticky sessions vs. the adapter — you need both, unless you eliminate one.**
The Redis adapter solves *fanout* (an emit on pod A reaches sockets on pod B). It
does not solve *session affinity*: Engine.IO's HTTP long-polling transport makes
multiple sequential requests per session, and if request 2 lands on a pod that
never saw the handshake you get `Session ID unknown` in a reconnect loop. Cookie
affinity plus HPA scale-in then guarantees mass disconnects.

**Decision (AD-7): set `transports: ['websocket']` on both client and server.** A
single upgrade-less WebSocket is one TCP connection pinned to one pod by
definition, so affinity is free. Every targeted browser has had WebSocket for a
decade. Keep polling behind an env flag as an escape hatch for hostile corporate
proxies. Note `client/src/config/index.js` currently lists
`['websocket', 'polling']` — that fallback must be removed or flagged.

**Authoritative roster.** Redis is the single source of truth; no pod caches
membership. Every join/leave is a **Lua script** executed atomically across
`members` + `sock:` + `hb` + `rooms:active`, so a concurrent join and leave cannot
interleave into a corrupt roster. `listPeers` becomes `HGETALL room:{id}:members`.
Split-brain is prevented by never letting a pod be authoritative for anything —
the pod is a dumb relay holding a socket handle. Store `instanceId` in each member
record so the reaper can detect "every member of this room claims a pod that no
longer exists."

**Liveness — three layers, all required:**

1. Socket.IO's own heartbeat (`pingInterval: 25000`, `pingTimeout: 20000`) catches
   most dead sockets and fires `disconnect` → normal cleanup path.
2. Every ping and inbound frame refreshes `sock:{socketId}` TTL and
   `ZADD room:{id}:hb socketId now`. A socket whose pod was `SIGKILL`ed never fires
   `disconnect`, so its Redis entry is only ever cleaned by TTL.
3. A **reaper** (leader-elected via `SET NX` lock) sweeps `rooms:active` every 30 s,
   runs `ZRANGEBYSCORE room:{id}:hb -inf now-90000` to find stale socket ids,
   removes them from `members`, and broadcasts `peer:left` so surviving clients
   tear down their `RTCPeerConnection`s.

Without step 3 you get ghost participants — black tiles that never leave. On
reconnect the client re-sends `room:join` carrying its prior id as `previousId`;
the server reconciles by removing the stale entry before adding the new one, so a
network flap doesn't double-count. **This is the server half of the C-5 fix; the
client half is in §3.5.**

### 2.5 Authentication & authorization

**Socket handshake — authenticate the connection, not each frame:**

```js
io.use(async (socket, next) => {
  const token = socket.handshake.auth?.token;           // never a query param
  try {
    const { payload } = await jwtVerify(token, JWKS, { issuer, audience });
    socket.data.user = { id: payload.sub, orgId: payload.org, guest: !!payload.gst };
    socket.data.exp  = payload.exp;
    next();
  } catch { next(new Error('unauthorized')); }
});
```

Access tokens are short (15 min); the socket outlives them. **Do not disconnect on
expiry mid-call** — that drops a meeting. The client refreshes via
`POST /api/auth/refresh` (httpOnly rotating refresh cookie) and emits
`auth:refresh`; a handler re-verifies and updates `socket.data.exp`. A server-side
interval emits `auth:expired` and disconnects only once the token is past a
5-minute grace window. Privileged actions re-check `exp` at call time and refuse a
stale token; passive media relay tolerates the grace window.

**Access model** driven by `rooms.access_mode`: `public` (link is the credential —
rate-limited, non-enumerable codes), `knock` (**default**; joiner lands in
`room:{id}:knock`, host admits), `passcode` (argon2id, constant-time compare,
per-IP attempt limit), `invite` (single-use token row), `org` (JWT `org` claim must
match `rooms.org_id`).

| Action | host | cohost | participant | viewer |
|---|---|---|---|---|
| mute others | ✔ | ✔ | ✘ | ✘ |
| kick / ban | ✔ | ✔ | ✘ | ✘ |
| admit from knock | ✔ | ✔ | ✘ | ✘ |
| start/stop recording | ✔ | policy | ✘ | ✘ |
| share screen | ✔ | ✔ | ✔ (host-revocable) | ✘ |
| lock room | ✔ | ✔ | ✘ | ✘ |
| promote to cohost | ✔ | ✘ | ✘ | ✘ |
| end for all | ✔ | ✘ | ✘ | ✘ |
| send chat | ✔ | ✔ | ✔ | ✘ |

Enforced server-side by a single `can(role, action)` table checked before every
privileged handler. Hiding buttons client-side is cosmetic only.

**Guest join stays** — it is currently the only mode.
`POST /api/rooms/:code/guest-token` mints a JWT with `gst: true`, 4-hour expiry,
and a **room-scoped `aud`**, so a guest token is worthless in any other room.
Create a `users` row with `is_guest = true` so `meeting_participants.user_id` is
never NULL for a real attendee and bans have something to hang off. Abuse control
is the rate limiter and the `knock` default, not identity: guests cannot create
rooms, cannot record, are capped per room, and their tokens are unforgeable and
non-transferable.

### 2.6 API surface

| Method | Path | Auth |
|---|---|---|
| POST | `/api/auth/refresh` | rotating refresh cookie |
| POST | `/api/rooms` | user |
| GET | `/api/rooms/:code` | public (returns name + `access_mode` only) |
| PATCH | `/api/rooms/:id` | host/owner |
| DELETE | `/api/rooms/:id` | owner |
| POST | `/api/rooms/:code/guest-token` | none, heavily rate-limited |
| POST | `/api/rooms/:code/verify-passcode` | none, rate-limited, returns scoped JWT |
| GET | `/api/rooms/:id/participants` | member of room |
| POST | `/api/rooms/:id/lock` · `/kick` · `/end` | host/cohost |
| POST | `/api/room/token` | authenticated — mints the SFU room JWT |
| GET | `/api/ice` | authenticated — ephemeral TURN credentials |
| POST | `/api/meetings/:id/recording:start` / `:stop` | host, gated on `recording_policy` |
| GET | `/api/recordings/:id/url` | meeting participant; 5-min presigned URL |
| DELETE | `/api/recordings/:id` | owner; soft-delete + async purge |
| GET | `/api/meetings/:id/chat?after=` | meeting participant (late-joiner history) |
| GET | `/healthz` · `/readyz` | none (`readyz` checks Redis + PG) |

### 2.7 Trust boundary hardening

**Zod replaces `validators.js` wholesale.** The current file's *behavior* (return
`null`, don't throw) is right; its *checks* are not — it only tests "non-empty
string" and truncates.

```js
const JoinRequest = z.object({
  roomId: z.string().regex(/^[a-z0-9-]{6,50}$/),      // was: any string, sliced
  displayName: z.string().trim().min(1).max(30),
  passcode: z.string().max(128).optional(),
  previousId: z.string().max(64).optional()
}).strict();                                          // reject unknown keys
```

The regex and `.strict()` close **S-5**: today `roomId` is *any* string truncated
to 50 chars, so `../`, control characters, and unicode homoglyphs all pass — which
becomes a real problem the moment `roomId` is a Redis key component.

Validation must exist on **both** HTTP and socket surfaces, because they are two
independent trust boundaries: an attacker with a valid token can emit arbitrary
socket frames without ever touching Express. Wrap once as
`socket.on('room:join', validated(JoinRequest, handler))` so no handler can forget.

**Cross-room relay check (fixes S-1):** before forwarding, assert
`roomManager.getRoomBySocket(socket.id) === roomManager.getRoomBySocket(to)`.
Drop and audit-log the frame otherwise.

**Rate limiting (fixes S-4):** `rate-limiter-flexible` backed by Redis — *not*
`express-rate-limit`'s memory store, which is per-pod and therefore N× too
permissive.

| Budget | Limit |
|---|---|
| Room creation | 5/hour/user |
| Join attempts | 20/min/IP |
| Passcode attempts | 5/15min per IP+room, exponential backoff |
| TURN credential mints | 60/hour/user |
| Signaling frames | ~30/sec/socket (SDP/ICE bursts are spiky at join, then near-zero) |
| Chat messages | 5/10s/socket |

Exceeding disconnects with a **reason** rather than dropping silently, so the
client can show something honest.

**TURN credentials (fixes S-6):** see §3.4 — the static secret lives only on the
server; `GET /api/ice` mints HMAC-SHA1 ephemeral credentials per authenticated
request and writes to `audit_log`.

### 2.8 Compliance & retention

**Recording consent is load-bearing, not decorative.** In two-party-consent
jurisdictions it is the legal basis. Capture it *before* the first encrypted byte
is written: on start, the server emits `recording:started` to every socket, each
client renders a persistent indicator, and `recordings.consent_captured` flips
true only once every present participant has acknowledged or taken the documented
opt-out (leaving).

**Retention:** `recordings.expires_at = now() + org policy` (default 30 days, hard
cap by plan). A nightly job finds expired rows, deletes the S3 object, sets
`status='deleted'`, nulls the key — with S3 lifecycle rules as the backstop for
when the job silently stops. Chat and `meeting_participants` get monthly partition
drops (default 90 days).

**DSAR** needs two real endpoints: export (everything joined on `user_id`) and
erasure (anonymize `meeting_participants.display_name`, null `user_id`, set
`chat_messages.redacted_at`, delete recordings where the user was the sole
participant). Erasure **cannot** cascade-delete a meeting other people attended —
which is precisely why those tables use `ON DELETE SET NULL` and a denormalized
`display_name`. IPs are stored as server-side HMACs: useful for abuse
investigation, not an identifier.

**E2EE — be honest about it (AD-10).** While the topology is P2P mesh, DTLS-SRTP
already gives genuine end-to-end encryption for free. **Introducing an SFU
destroys that property** — the SFU terminates SRTP and can see plaintext media.
The path back is per-frame encryption above SRTP: `RTCRtpScriptTransform` (the
standardized successor to Insertable Streams) applying **SFrame (RFC 9678)**, with
group key agreement via **MLS (RFC 9420)** so keys rotate on every join/leave.

Honest cost: Safari and Firefox support lags, so those browsers get a degraded or
E2EE-off path; server-side recording becomes impossible without participant-side
capture or a key escrow that voids the guarantee; server-side transcription, noise
suppression, and virtual backgrounds all break; and you inherit real cryptographic
key-management code. **This is a quarter of engineering, not a sprint.** Do it
when a customer pays for it — and until then, do not claim E2EE with an SFU in the
path.

**Audit log** rows for: `auth.login`, `auth.fail`, `room.create`, `room.delete`,
`room.lock`, `participant.kick`, `participant.ban`, `role.promote`,
`recording.start`, `recording.stop`, `recording.download`, `recording.delete`,
`turn.mint`, `settings.change`, `dsar.export`, `dsar.erase`. Append-only — revoke
`UPDATE`/`DELETE` from the application role; only a separate retention role drops
old partitions. Retain 1–2 years. This is the table that survives the erasure job
and answers "who removed that person" and "who downloaded that recording."

---
<a id="part-3--media-plane"></a>
## Part 3 — Media plane: SFU, simulcast, SVC

### 3.1 Why mesh dies, and what replaces it

In full mesh each client runs `N-1` independent encoders and uploads `N-1` copies
of its own video. Encode cost and uplink scale linearly per client; connection
count scales `O(N²)` per room.

| Profile | Codec bitrate (VP8/H.264, 30fps) |
|---|---|
| 720p | 1,500–2,000 kbps (use 1,700) |
| 540p | 800 kbps |
| 360p | 500 kbps |
| 180p15 | 150 kbps |
| Opus mono | 32 kbps (+DTX) |

Uplink at 720p with no simulcast — **this is today's code**:

| N | Uplink required |
|---|---|
| 4 | 3 × 1.73 = **5.2 Mbps** |
| 6 | **8.7 Mbps** |
| 8 | **12.1 Mbps** |

Median residential upload is 10–20 Mbps in the US, but 2–5 Mbps on LTE and across
much of the world.

**CPU is the harder wall.** A software VP8 720p30 encoder costs ~15–25% of a
modern desktop core. Three ≈ 60% of a core, plus three decoders. On a mid-range
laptop or any phone you hit thermal throttle within minutes, and Chrome reports
`qualityLimitationReason: "cpu"` while silently dropping framerate for *all*
peers. Hardware encoders do not save you — browsers expose only 1–3 concurrent
hardware encode sessions, so encoder 4+ falls back to software.

**`MAX_ROOM_SIZE=4` is therefore honest engineering, not laziness.** Mesh
genuinely does not go further, and simulcast *in* a mesh is strictly worse (you
would upload 3 layers × N−1).

An SFU changes the math to: **one upload of a 3-layer simulcast ladder
(~2.35 Mbps) regardless of N**, one encoder set, and a download the server
chooses per subscriber.

#### Decision matrix

Cost assumptions: ~1.5 Mbps average receive per participant → **~11 MB per
participant-minute of egress**; monthly volume at C concurrent = C × 7,200
participant-minutes (4h/day × 30 days).

| | Node integration | SVC support | Horizontal scaling | Recording | Ops burden | Lock-in / exit |
|---|---|---|---|---|---|---|
| **mediasoup 3.26** | Native — it *is* a Node lib (C++ worker subprocess per core) | VP9 K-SVC + AV1, full manual control | You write it: `pipeTransport` between routers, your own LB | You build it (raw RTP → ffmpeg/GStreamer) | **High** — you own routing, layer selection, and the entire client media layer | None — but exit means you wrote everything |
| **LiveKit OSS** | Go binary + `livekit-server-sdk` (npm) for tokens/webhooks | Simulcast + VP9/AV1 SVC, dynacast, adaptive stream — built in | Redis + node discovery, real multi-node | Egress service (S3/MP4/HLS) built in | **Low-medium** — one binary, one Redis | Apache-2.0; Cloud↔OSS are API-identical, exit is a config change |
| **Janus** | C plugin model; Node only over HTTP/WS API | Simulcast yes; SVC partial | Manual, per-instance | Plugin (.mjr → post-process) | High, C-centric, awkward for a JS team | Low lock-in, high rewrite cost |
| **Pion / ion-sfu** | Go; ion-sfu effectively unmaintained | You implement it | DIY | DIY | **Highest** — you are writing an SFU | N/A — don't |
| **LiveKit Cloud** | Same SDK as OSS | Same | Theirs | Included | Near-zero | Lowest of all managed |
| **Cloudflare Realtime SFU** | HTTP API, **bring your own signaling** | Forwards what you send; no server-side layer selection for you | Anycast, theirs | None | Near-zero | Moderate — custom HTTP API, but thin |
| **Daily / Agora** | Their SDK, their room model | Yes | Theirs | Included | Zero | **High** — proprietary client SDK |
| **Twilio Video** | — | — | — | — | — | **Discontinued Dec 2024.** Only NTS/TURN survives. Not an option. |

Monthly cost:

| Concurrent | p-min/mo | Egress | Cloudflare @$0.05/GB (1 TB free) | LiveKit Cloud (~$0.0005/p-min + tier) | Agora HD (~$3.99/1k min) | Self-host (Hetzner CCX, 20 TB incl.) |
|---|---|---|---|---|---|---|
| 100 | 720k | 7.9 TB | ~$345 | ~$360 + $50–500 tier | ~$2,870 | **~$70–140** (1–2 boxes) |
| 1,000 | 7.2M | 79 TB | ~$3,900 | ~$3,600 + tier | ~$28,700 | ~$800 (10–15 boxes) + ops |
| 10,000 | 72M | 790 TB | ~$39,400 | negotiated | negotiated | ~$8k + a dedicated SRE |

> **The egress trap.** On AWS at $0.09/GB, "self-hosting" costs **$711/mo at
> C=100 — more than managed**. Self-hosting is only cheap on flat-rate-bandwidth
> providers (Hetzner, OVH, Scaleway). Never price a self-host plan on hyperscaler
> egress.

#### Recommendation (AD-2)

**LiveKit — Cloud first, self-hosted OSS at volume.**

The deciding factor is that client-side integration work is done *once* and is
valid on both paths — same SDK, same room/track model, same tokens. That makes
the Cloud-vs-self-host question a **reversible config change**, not an
architectural commitment; see §1.4 for the cost analysis that sets the crossover
point, and §5.6 for the egress math that makes hosting choice dominate it. For a small
team on plain Node/CommonJS, a single Go binary plus a token-minting route is
about a week. mediasoup is that same week **plus four to eight more** writing
router topology, per-subscriber layer selection, a dynacast equivalent, and a
full replacement for `client/src/core/webrtc/*`. LiveKit also ships what you
would otherwise defer forever: dominant-speaker events, adaptive stream,
dynacast, screen share as a *second* track, and reliable/lossy data messages that
directly replace `dataChannelHub`.

**Fallback (AD-3): Cloudflare Realtime SFU.** $0.05/GB, no servers, 1 TB free,
and it deliberately does *not* own signaling — so `server/signaling/*` and the
existing Socket.IO wire protocol survive nearly intact. The cost is implementing
subscriber layer selection and dominant-speaker detection yourself. Take this if
ops time is scarcer than engineering time.

**Do not pick mediasoup unless someone on the team has shipped it before.**

#### Migration impact on the existing tree

**Survives largely intact:** `server/index.js`, `server/http/createHttpApp.js`,
`server/utils/logger.js`, `server/rooms/roomManager.js` (becomes a registry
mapping roomId → LiveKit room + participant identities),
`server/signaling/events.js` (keep the `room:*` / `peer:*` half, delete
`signal:*`), and the whole `client/src/core/eventBus.js` + `pluginManager.js` +
`plugins/*` + `components/*` + `hooks/*` surface. **The EventBus architecture is
what makes this migration survivable.**

**Deleted or gutted:** `peerConnectionFactory.js`, `peerRegistry.js`,
`webrtcManager.js`, `screenShareController.js` (LiveKit `Room`/`RemoteParticipant`
replace them; screen share becomes `setScreenShareEnabled(true)` publishing a
*second* track — **the `replaceTrack()` camera-swap hack disappears, fixing
C-8**), `dataChannelHub.js` (→ `room.localParticipant.publishData`),
`server/signaling/signalHandlers.js`, and the `signal:*` half of `validators.js`
— SDP/ICE relay vanishes because clients negotiate with the SFU directly, which
also **eliminates S-1 by construction**.

**New:** `POST /api/room/token` in `createHttpApp.js`, minting a LiveKit
`AccessToken` JWT (room name, identity, grants, TTL ≤ 6h). Same place the TURN
credential endpoint goes.

### 3.2 Simulcast and SVC

Encodings can **only** be declared at transceiver-creation time. `setParameters`
can later modify `active` / `maxBitrate`, but cannot add layers.

```js
const sendEncodings = [
  { rid: 'q', scaleResolutionDownBy: 4, maxBitrate:   150_000, maxFramerate: 15, scalabilityMode: 'L1T3' },
  { rid: 'h', scaleResolutionDownBy: 2, maxBitrate:   500_000, maxFramerate: 30, scalabilityMode: 'L1T3' },
  { rid: 'f', scaleResolutionDownBy: 1, maxBitrate: 1_700_000, maxFramerate: 30, scalabilityMode: 'L1T3' },
];
pc.addTransceiver(videoTrack, { direction: 'sendonly', sendEncodings });
```

Order low→high — libwebrtc historically mis-assigns rids otherwise.

**Screen share needs a different ladder:** single encoding,
`contentHint = 'detail'` with `maxFramerate: 5` at ~600 kbps for slides and code,
or `contentHint = 'motion'` at 30fps / 2.5 Mbps for video playback.

Runtime layer kill:

```js
const p = sender.getParameters();
p.encodings[2].active = false;         // stop encoding 720p entirely
await sender.setParameters(p);
```

#### SVC status, 2026

| `scalabilityMode` | What it does | Use when |
|---|---|---|
| `L1T3` | Temporal-only, 3 layers — universal across VP8/H.264/VP9/AV1 | Always, as the per-encoding baseline |
| `L3T3_KEY` | VP9 K-SVC: 3 spatial × 3 temporal, inter-layer prediction **only on keyframes**, so the SFU switches spatial layers without requesting a new keyframe | Desktop Chrome/Edge; this is what Google Meet ships |
| `L1T3` on AV1 | Best low-bitrate quality | The bottom layer and screen share |

Chrome/Edge have had SVC since M111 and VP9/AV1 simulcast since M113. Firefox
covers temporal modes. **Safari still has no meaningful SVC** and remains
H.264-first — so Safari is a simulcast-H.264 path, not an SVC path. AV1 hardware
decode is limited to recent Apple silicon and recent Intel/AMD/Qualcomm; on
anything older, AV1 decode is software and expensive — which is exactly the
low-end device you were trying to help.

**SVC beats simulcast** when one encoder instance is worth ~30–40% CPU vs three;
total uplink is lower (L3T3 ≈ 1.2× the top layer vs simulcast's ≈ 1.4×); and
layer switching is instant with K-SVC.

**Simulcast beats SVC** when receivers are heterogeneous or include Safari, when
you want hardware H.264 encode on mobile, or when the SFU is dumb (Cloudflare)
and you want independent, trivially-forwardable streams.

**Decision (AD-4): simulcast is the baseline; VP9 K-SVC is an opportunistic
upgrade on capable senders.**

#### Codec strategy

Negotiate VP8 + H.264 + VP9 (+ AV1 where offered). Prefer H.264 on mobile for
hardware encode and battery; VP9 on desktop for K-SVC; AV1 for the low layer and
screen share where its low-bitrate advantage is real.

```js
const caps = RTCRtpSender.getCapabilities('video');
const order = ['video/VP9', 'video/H264', 'video/VP8', 'video/AV1'];
transceiver.setCodecPreferences(order.flatMap(m => caps.codecs.filter(c => c.mimeType === m)));
```

#### Server-side layer selection

Inputs, in priority order:

1. The subscriber's downlink estimate from transport-cc/REMB on the SFU→client leg.
2. The **rendered tile size** the client reports (CSS px × `devicePixelRatio`) —
   LiveKit's `adaptiveStream` derives this automatically from the attached
   `<video>` element.
3. Pinned / dominant-speaker state.
4. Element visibility (`IntersectionObserver`) and `document.visibilityState`.

The publisher-side complement is **dynacast**: if no subscriber consumes layer
`f`, tell the publisher to set `encodings[2].active = false`. In a 20-tile grid
with nobody pinned, that stops 20 720p encoders.

### 3.3 Bandwidth & quality control

Subscription policy is where the real savings are — not codec choice.

| Tile state | Subscribe |
|---|---|
| Pinned or dominant speaker, large | `f` (720p) |
| Visible grid tile ≤ 320 CSS px | `q` (180p15) |
| Visible, 320–640 px | `h` (360p) |
| Scrolled out of view / tab hidden | video **unsubscribed**, audio only |
| Beyond 9–12 visible tiles | audio only, avatar rendered |

**Active speaker.** Use the RFC 6464 `ssrc-audio-level` header extension (Chrome
sends it by default); the SFU computes dominant speaker with hysteresis —
~300 ms attack, ~2 s hold — to stop the pinned tile flickering during crosstalk.
LiveKit gives you `RoomEvent.ActiveSpeakersChanged` free. With a dumb SFU, the
client-side substitute is `receiver.getSynchronizationSources()[0].audioLevel`
polled per frame — it reads the header extension **without decoding**, so it
costs nothing.

**`getStats()` — collect every 2 s, keep p50/p95 per session, ship on `pagehide`
via `navigator.sendBeacon`.** This closes **H-7**.

| Stat (report type) | User-visible symptom |
|---|---|
| `roundTripTime` (candidate-pair) > 300 ms | People talk over each other; awkward turn-taking |
| `jitter` (inbound-rtp audio) > 30 ms | Choppy, warbly audio |
| `packetsLost / packetsReceived` > 3% | Dropouts, video macroblocking |
| `concealedSamples / totalSamplesReceived` > 5% | **Best single proxy for "audio sounds bad"** |
| `freezeCount`, `totalFreezesDuration` (inbound video) | "Their video is frozen" |
| `framesPerSecond` < 15 | Stuttery, slideshow motion |
| `qualityLimitationReason` = `cpu` | Laptop hot / too many encoders → blurry outgoing video |
| `qualityLimitationReason` = `bandwidth` | Uplink saturated → blurry outgoing video |
| `availableOutgoingBitrate` (candidate-pair) | The number that drives every ladder decision |
| `nackCount`, `pliCount` spikes | Keyframe storms → visible pulsing/blockiness |

**Congestion tiers** — hysteretic: fall fast, climb one tier at a time after 30 s
of headroom.

1. `availableOutgoingBitrate` < 90% of target for 5 s, **or**
   `qualityLimitationReason === 'bandwidth'` → `encodings[2].active = false`.
2. < 400 kbps → `q` only; `maxFramerate: 15`, 180p.
3. < 200 kbps, or `packetsLost` > 10% sustained 10 s → `sender.replaceTrack(null)`,
   show avatar, toast: *"Video paused to keep audio clear."*
4. Audio floor: Opus with `usedtx=1`, `maxaveragebitrate=16000`, `ptime=60`.

For `qualityLimitationReason === 'cpu'`, **drop framerate before resolution** —
720p15 reads better than 360p30 for talking heads.

### 3.4 TURN infrastructure

Current state is a live security hole (**S-6**): static long-lived TURN
credentials compiled into the Vite bundle via `VITE_TURN_*` are permanently
harvestable and will be used as a free proxy.

**coturn config:**

```
listening-port=3478
tls-listening-port=5349
fingerprint
lt-cred-mech
use-auth-secret
static-auth-secret=<32 random bytes, hex>
realm=turn.slime.example
external-ip=<public-ip>/<private-ip>     # mandatory behind cloud NAT
min-port=49160
max-port=49400
stale-nonce=600
no-multicast-peers
denied-peer-ip=10.0.0.0-10.255.255.255
denied-peer-ip=172.16.0.0-172.31.255.255
denied-peer-ip=192.168.0.0-192.168.255.255
denied-peer-ip=169.254.0.0-169.254.255.255
total-quota=100
no-cli
cert=/etc/letsencrypt/live/turn.slime.example/fullchain.pem
pkey=/etc/letsencrypt/live/turn.slime.example/privkey.pem
```

The `denied-peer-ip` block is not optional — without it your TURN server will
relay traffic into your own private network.

**Credential minting** — new route in `server/http/createHttpApp.js`:

```js
const crypto = require('crypto');
app.get('/api/ice', (req, res) => {
  const ttl = 12 * 3600;
  const username = `${Math.floor(Date.now() / 1000) + ttl}:${req.session?.uid || 'anon'}`;
  const credential = crypto.createHmac('sha1', process.env.TURN_SECRET)
    .update(username).digest('base64');
  res.json({ ttl, iceServers: [
    { urls: 'stun:turn.slime.example:3478' },
    { urls: [
        'turn:turn.slime.example:3478?transport=udp',
        'turn:turn.slime.example:3478?transport=tcp',
        'turns:turn.slime.example:443?transport=tcp',
      ], username, credential },
  ]});
});
```

Username format is exactly `<unix-expiry>:<userid>`; password is
`base64(HMAC-SHA1(static-auth-secret, username))`. coturn recomputes it on every
allocation, so there is **no shared database** and any number of coturn nodes work
as long as they share the secret. Fetch this on join *before* `getUserMedia`, and
re-fetch on every ICE restart — a two-hour call outlives most sensible TTLs.

**TLS on 443** (`turns:...:443?transport=tcp`) is what gets through corporate
firewalls that permit only 80/443. It needs a dedicated IP or SNI routing — it
cannot share `:443` with your web server on the same IP. TLS-inspecting proxies
will still break it; budget **1–3% hard failure with no fallback**. Relay over
TCP/TLS is materially worse than UDP (head-of-line blocking, retransmit
amplification, ~10–15% byte overhead), so keep the UDP URL first in the array.

**Sizing.** A relayed participant at ~1.5 Mbps each way pushes ~1.35 GB/hour
through the relay in each direction. Typical relay rate is **15–25%** of
general-population sessions and **60–70%** inside managed corporate networks.

Keep that number down by: enabling IPv6 on the TURN host and clients (frequently
sidesteps NAT entirely), giving the SFU a public IP with a wide UDP port range so
most clients land srflx→host, **never** setting `iceTransportPolicy: 'relay'` in
production, and co-locating TURN with the SFU region.

**Managed options:**

| Provider | Price | Per relayed participant-hour |
|---|---|---|
| **Cloudflare Realtime TURN** | $0.05/GB, **1 TB/mo free**, anycast, TLS 443 included | ~$0.07 |
| Twilio NTS | $0.40/GB US, $0.60 APAC, $0.80 AU/BR | ~$0.54 — *more expensive than the SFU itself* |
| Metered | Free to 500 MB, then ~$99/mo tiers | — |
| Xirsys | ~$0.30–0.50/GB | — |
| **Self-hosted coturn** | €5 Hetzner CX22, 20 TB included ≈ 14,800 relayed participant-hours/mo | ~$0.0003 |

**Decision (AD-9): start on Cloudflare TURN, move to self-hosted coturn at volume.**

### 3.5 Signaling correctness gaps — fix BEFORE any SFU work

These are bugs in the mesh shipping *today*, and they are prerequisites for
correct SFU behavior: perfect negotiation and candidate queueing matter just as
much against an SFU as against a peer.

#### S0 — ICE candidate queueing (fixes **C-2**)

`addIceCandidate()` before the remote description exists throws
`InvalidStateError` and the candidate is lost. This is not rare: trickle starts
the instant `setLocalDescription` resolves, and Socket.IO gives **no ordering
guarantee across the server relay hop**, so `signal:ice-candidate` routinely
beats `signal:offer`/`signal:answer`.

*Failure mode today:* intermittent "A can see B but B can't see A", or a call
that works only on the same LAN (host candidates suffice) and fails on cellular.

*Fix:* a per-peer `pendingCandidates[]` in `peerRegistry.js`, flushed after
`setRemoteDescription` resolves, and re-armed during rollback windows.

#### S0 — Perfect negotiation / glare (fixes **C-6**, unblocks **C-3**)

The current rule (joiner offers to all existing peers) is only *accidentally*
safe because renegotiation never happens after join — screen share sidesteps it
by reusing the single video m-line via `replaceTrack()`. The moment you add a
second track, enable a camera that was off at join, or add an SFU-era
transceiver, two simultaneous offers deadlock the connection permanently.

```js
let makingOffer = false, ignoreOffer = false;
const polite = myId < peerId;

pc.onnegotiationneeded = async () => {
  try { makingOffer = true;
        await pc.setLocalDescription();
        send('signal:offer', { to: peerId, sdp: pc.localDescription });
  } finally { makingOffer = false; }
};

async function onDescription({ sdp }) {
  const collision = sdp.type === 'offer' && (makingOffer || pc.signalingState !== 'stable');
  ignoreOffer = !polite && collision;
  if (ignoreOffer) return;
  await pc.setRemoteDescription(sdp);              // implicit rollback when polite
  if (sdp.type === 'offer') {
    await pc.setLocalDescription();
    send('signal:answer', { to: peerId, sdp: pc.localDescription });
  }
}

async function onCandidate(c) {
  try { await pc.addIceCandidate(c); }
  catch (e) { if (!ignoreOffer) throw e; }
}
```

**Critically: offers must be driven by `negotiationneeded`, not by the
`peer:joined` handler.**

#### S1 — ICE restart instead of teardown (fixes **C-1**)

`disconnected` and `failed` are **not** the same thing. `disconnected` fires after
a few seconds of no incoming traffic — Wi-Fi→cellular handoff, VPN flap, tunnel
roam — and self-heals within 10–30 s a large fraction of the time. Tearing down
at `disconnected` (current behavior) guarantees a visible
participant-drop-and-rejoin flash on **every** network blip.

*Correct:* on `disconnected`, start an 8–10 s timer, cancelled if state returns
to `connected`. On expiry or on `failed`, the **impolite** peer calls
`pc.restartIce()` with freshly-minted TURN credentials. Only after two failed
restarts (~30 s) destroy the `RTCPeerConnection`. ICE restart preserves
DTLS/SRTP state and media configuration — dramatically cheaper and faster than a
rebuild.

#### S1 — Reconnect / rejoin semantics (fixes **C-5**)

`roomManager.js` keys both maps on `socket.id`, which **changes on every
Socket.IO reconnect**. A transport blip therefore reads as leave-then-join-as-a-
stranger, and the *old* entry survives until `disconnect` fires — up to
`pingInterval + pingTimeout` (~45 s at defaults).

*Consequences:* ghost participants in the roster, and a 3-person room that
reports `room:full` because a phantom holds the fourth slot.

*Fix:* a client-generated `participantId` in `sessionStorage` becomes the room
map key; `socket.id` becomes a mutable transport handle; `room:join` with a known
`participantId` performs a **replace**, not an **add**. Add a ~10 s grace window
before emitting `peer:left`, and reap on heartbeat rather than only on
`disconnect`.

#### S1 — Missing authorization on `signal:*` relay (fixes **S-1**)

Verify the `to` socket is in the *sender's* room. Without it, any socket that can
guess or observe a socket id can inject SDP into any room. **This bug does not go
away with an SFU** — it becomes "any socket can mint a token for any room" — so
fix the pattern now.

#### S2 — Join/roster race

No ack on `room:join`, so a `peer:joined` broadcast can reach a client before its
own `room:joined` roster does, leaving `peerRegistry` with an entry it cannot
reconcile. Use a Socket.IO ack (`socket.emit('room:join', payload, cb)`) and
buffer peer events until the ack lands.

#### S2 — No negotiation versioning

A duplicated delivery re-runs `setRemoteDescription` on stale SDP. Attach a
monotonic `negotiationId` per peer pair; drop anything older than the last
applied.

#### S2 — No leave on unload

Add `pagehide` + `navigator.sendBeacon('/api/leave', …)`. `beforeunload` is
unreliable on mobile Safari.

#### S2 — Media-less join (fixes **C-4**)

If `getUserMedia` is denied or the user joins with the camera off, no m-line
exists, and enabling the camera later requires a renegotiation the code cannot
perform. *Fix:* always `addTransceiver('audio', {direction:'sendrecv'})` and
`addTransceiver('video', {direction:'sendrecv'})` at join, then `replaceTrack()`
real tracks in.

#### S3 — `bundlePolicy`

Set `{ bundlePolicy: 'max-bundle', rtcpMuxPolicy: 'require' }` in
`peerConnectionFactory.js`. One candidate-gathering pass and one TURN allocation
instead of one per m-line — this directly cuts the TURN bill.

**Sequencing:** the S0/S1 fixes are **2–3 days**. The TURN credential endpoint is
**half a day** and closes a live security hole. Only then start the SFU swap.

---
<a id="part-4--testing-strategy"></a>
## Part 4 — Testing strategy

### 4.1 The pyramid deforms here

The classic pyramid assumes the top layer is expensive because it is *slow*. Here
the top layer is expensive because it is **non-deterministic**: ICE gathering,
DTLS handshakes, bandwidth-estimation ramp-up, and codec negotiation have no fixed
timing contract. Meanwhile the most defect-dense code in sLime —
`WebRTCManager`'s negotiation state machine — is unreachable by unit tests without
a real `RTCPeerConnection`.

So the pyramid becomes a **diamond with a detached top**: thin unit base, fat
integration middle, a real-browser E2E layer smaller than you'd like but
non-optional, and a separate non-CI tier for media quality.

| Tier | Target count (end of roadmap) | Runtime | Runs where | Determinism |
|---|---|---|---|---|
| Unit | ~180 tests | < 5 s | every PR | strict |
| Component (RTL + Vitest) | ~70 tests | < 30 s | every PR | strict |
| Integration (socket protocol, in-process server) | ~90 tests | < 90 s | every PR | strict |
| E2E (real Chromium, real `getUserMedia`) | ~35 scenarios | 8–15 min | merge + nightly | tolerant asserts |
| Media quality / soak / load | ~12 profiles | 30 min – 8 h | nightly / pre-release | **statistical, not per-run pass/fail** |

**Unit** — room capacity math, `roomUrl` parsing (the existing dead
`client/src/utils/roomUrl.test.js`), validators, `eventBus` subscribe/emit/
unsubscribe plus listener-leak assertions, `PluginManager` registration ordering,
`PeerRegistry` as a pure map, and — once the SFU lands — **simulcast
encoding-ladder selection** (given downlink estimate + layer count + CPU pressure,
which spatial layer?). That last one is pure arithmetic, deserves a table-driven
test with ~30 cases, and is the cheapest high-value test in the whole plan.

**Component** — Vitest with `environment: 'jsdom'` + `@testing-library/react`.
jsdom has **no** `RTCPeerConnection`, `MediaStream`, `MediaStreamTrack`, or
`navigator.mediaDevices`, so a shared `client/test/fakes/media.js` must install
them in `setupFiles`. Test hooks with `renderHook`: `useLocalStream`
permission-denied and device-not-found paths, `useChat` ordering and
optimistic-send rollback, `useEmoji` throttling, `useScreenShare` teardown,
`useMeeting` transitions. Assert on rendered state, never RTC internals.

**Integration** — extend the existing `server/signaling/signaling.test.js`
pattern, which is already correct: `http.createServer(...).listen(0)`, read
`server.address().port`, drive N `socket.io-client` instances. This is where the
wire protocol, room lifecycle, capacity rejection, reconnect/rejoin, and
(post-roadmap) Postgres + Redis adapter fan-out get covered. Use
`node --test --test-concurrency=1` for these files and always `t.after()` close
every socket and the server — **leaked handles are the #1 cause of hanging
`node --test` runs.**

**Media quality tier** produces *numbers with variance*, not booleans. Gate on
trend regression (e.g. p95 time-to-first-frame regressed >25% vs the last 10
nightly runs), never on a single run.

### 4.2 Faking media and WebRTC

**Chromium flags** — exact Playwright launch options:

```js
// e2e/fixtures/participant.js
const args = (name) => [
  '--use-fake-device-for-media-stream',            // synthesize cam/mic
  '--use-fake-ui-for-media-stream',                // auto-accept the permission prompt
  `--use-file-for-fake-video-capture=${FIX}/${name}.y4m`,
  `--use-file-for-fake-audio-capture=${FIX}/${name}.wav`,
  '--allow-file-access-from-files',
  '--autoplay-policy=no-user-gesture-required',    // remote <video> must not need a click
  '--disable-features=WebRtcHideLocalIpsWithMdns', // mDNS candidates are opaque in CI
  '--mute-audio',                                  // don't blow up CI agents' audio stack
];
const browser = await chromium.launch({ args: args('alice') });
```

> **Critical gotcha.** `--use-file-for-fake-video-capture` is a **browser-process**
> flag, not a context flag. For Alice and Bob to have *visually distinguishable*
> feeds you need two `chromium.launch()` calls, not two contexts of one browser.
> Use contexts when participants can share one fake feed; separate browsers when a
> test asserts *which* stream landed in *which* tile.

**Deterministic fixtures with ffmpeg.** Do not commit Y4M (640×480 yuv420p @30fps
≈ 13.8 MB/s) — generate in a CI step and cache by hash.

```bash
# frame-numbered video: you can crop and assert WHICH frame arrived
ffmpeg -f lavfi -i testsrc=size=640x480:rate=30:duration=20 \
  -vf "drawtext=text='%{frame_num}':x=24:y=24:fontsize=72:fontcolor=white:box=1:boxcolor=black" \
  -pix_fmt yuv420p fixtures/alice.y4m

# solid-color identity fixture: cheap single-pixel assertion, codec-robust
ffmpeg -f lavfi -i color=c=0x00C853:size=320x240:rate=15:duration=60 -pix_fmt yuv420p fixtures/bob.y4m

# per-participant tone so you can attribute audio by frequency
ffmpeg -f lavfi -i "sine=frequency=440:duration=60" -ar 48000 -ac 1 -c:a pcm_s16le fixtures/alice.wav
ffmpeg -f lavfi -i "sine=frequency=880:duration=60" -ar 48000 -ac 1 -c:a pcm_s16le fixtures/bob.wav
```

Chrome loops both files, so duration only needs to exceed the test. Audio must be
16-bit PCM; 48 kHz mono is safest.

**Node-side fakes.** `@roamhq/wrtc` is the maintained fork of the abandoned
`node-webrtc` and gives a real `RTCPeerConnection` in Node — use it for headless
negotiation tests of `WebRTCManager` and for load-generating bots.
`node-datachannel` (libdatachannel) is lighter and better for `DataChannelHub`
tests; `werift` is pure TS and useful when native builds are a CI liability. For
component tests, hand-roll a `FakeRTCPeerConnection` recording
`setLocalDescription`/`setRemoteDescription`/`addIceCandidate` call order and
letting the test drive `onsignalingstatechange`, plus `getUserMedia` stubbed to
return a `MediaStream` of canvas-`captureStream()` tracks.

**Determinism rules.**

*Assert on:* state-transition **sequences** (`stable → have-local-offer →
stable`), `eventBus` emissions and their order, perfect-negotiation glare outcome
(polite peer rolls back, impolite one doesn't), idempotency of double-join, and
cleanup (zero listeners, zero senders after leave).

*Never assert on:* wall-clock durations, ICE candidate counts or types, SDP string
equality (fingerprints, ufrag, and m-line ordering are random),
`iceConnectionState === 'connected'` alone (accept `connected|completed`), or
which candidate pair won.

Use `expect.poll` with a generous ceiling **and** a fail-fast on terminal states
(`failed`, `closed`) so a broken run dies in 2 s instead of timing out at 30 s.

### 4.3 E2E with multiple participants

One `browser.newContext()` per participant — contexts get isolated storage,
cookies, permissions, and (post-auth) separate sessions, which is exactly the
participant boundary.

```js
const ctx = await browser.newContext({ permissions: ['camera', 'microphone'] });
// or: await ctx.grantPermissions(['camera','microphone'], { origin: BASE_URL });
const page = await ctx.newPage();
```

Wrap in a `joinRoom(browser, roomId, name)` helper returning `{ ctx, page }`;
build N-party tests as `Promise.all(names.map(joinRoom))`. Firefox does not read
Chrome's flags — set `firefoxUserPrefs: { 'media.navigator.streams.fake': true,
'media.navigator.permission.disabled': true }`. WebKit has no fake-device
equivalent; keep it out of the media matrix.

**Verify media actually flows with `getStats()`, not screenshots.** Expose a
test-only hook from `PeerRegistry` behind `import.meta.env.VITE_TEST_HOOKS`:

```js
const sample = () => page.evaluate(async (peerId) => {
  const pc = window.__slime.pc(peerId);
  let v = null;
  (await pc.getStats()).forEach(r => { if (r.type === 'inbound-rtp' && r.kind === 'video') v = r; });
  return v && { bytes: v.bytesReceived, frames: v.framesDecoded, freezes: v.freezeCount };
}, 'bob');

const a = await sample();
await expect.poll(async () => (await sample()).bytes, { timeout: 15000 })
  .toBeGreaterThan(a.bytes + 20000);
expect((await sample()).frames).toBeGreaterThan(0);
```

**Two samples with a monotonic-increase assertion beats any single-shot
threshold.**

**Pixel assertion** for cases where you must prove the *right* stream reached the
*right* tile — sample the solid-color fixture:

```js
const rgb = await page.evaluate(() => {
  const v = document.querySelector('[data-testid="remote-video-bob"]');
  const c = Object.assign(document.createElement('canvas'), { width: 32, height: 32 });
  const g = c.getContext('2d'); g.drawImage(v, 0, 0, 32, 32);
  return [...g.getImageData(16, 16, 1, 1).data].slice(0, 3);
});
expect(rgb[1]).toBeGreaterThan(150); // 0x00C853 -> green-dominant, +/-20/channel tolerance
```

Tolerance is mandatory — YUV↔RGB conversion and lossy encoding shift values.

**Scenario catalogue.**

| # | Name | Assert on | Tier |
|---|---|---|---|
| E1 | two-party join | both tiles, `bytesReceived`↑ both ways | PR smoke |
| E2 | N-party join (N=4, 8, 12) | N−1 tiles each, all inbound flowing | merge |
| E3 | late joiner | joiner sees all existing; existing see joiner | merge |
| E4 | peer leaves mid-call | tile removed, PC closed, no leaked senders | merge |
| E5 | network drop + ICE restart | `iceConnectionState` recovers, bytes resume | nightly |
| E6 | mute/unmute propagation | remote mute indicator + `audioLevel`→0 | merge |
| E7 | camera off / on | track `enabled=false`, placeholder avatar shown | merge |
| E8 | screen share start / stop | second stream, correct `contentHint` | merge |
| E9 | screen-share late-joiner catch-up | joiner receives active share without restart | nightly |
| E10 | chat delivery + ordering | 50 rapid msgs, order preserved on all peers | PR smoke |
| E11 | room full rejection | correct error event, no PC created | merge |
| E12 | refresh and rejoin | old peer reaped, new peer id, **no ghost tile** | merge |
| E13 | tab backgrounded 60 s | no freeze on return; RAF-throttling tolerated | nightly |
| E14 | duplicate join (same session, 2 tabs) | both allowed *or* cleanly rejected — pick one | merge |
| E15 | TURN-relay-only path | `iceTransportPolicy:'relay'` still connects | nightly |
| E16 | kick / ban *(future)* | target disconnected, cannot rejoin | — |
| E17 | recording start/stop *(future)* | artifact produced, duration within ±2 s | — |

### 4.4 Network impairment testing

> **Say it plainly: CDP throttling does not touch WebRTC media.**
> `Network.emulateNetworkConditions` shapes the browser's HTTP/WebSocket stack
> only; RTP over UDP bypasses it entirely. It is also now deprecated in
> tip-of-tree in favour of the experimental `Network.emulateNetworkConditionsByRule`
> and `Network.overrideNetworkState`.

Use CDP for **signaling** degradation only — slow WS handshake, offline/online
reconnect:

```js
const cdp = await context.newCDPSession(page);
await cdp.send('Network.emulateNetworkConditions',
  { offline: false, latency: 300, downloadThroughput: 750e3/8, uploadThroughput: 250e3/8 });
```

For real media impairment you need the kernel. Run E2E in a container with
`--cap-add=NET_ADMIN`:

```bash
tc qdisc add dev eth0 root netem \
  delay 150ms 30ms distribution normal loss 2% rate 750kbit
tc qdisc change dev eth0 root netem loss 8% duplicate 1% reorder 5% 50%
tc qdisc del dev eth0 root                     # restore
```

`pumba netem` applies the same to already-running containers without exec'ing in.
**toxiproxy** covers every *TCP* dependency — signaling WS, TURN/TCP:443,
Postgres, Redis — with `latency`, `bandwidth`, `slicer`, and `timeout` toxics; it
cannot do UDP, so it complements rather than replaces netem.

| Profile | Shape | Expected outcome |
|---|---|---|
| `clean` | no impairment | full resolution, `freezeCount` 0 |
| `3g-mobile` | 750 kbit / 300 ms / 2% loss | drops to lowest simulcast layer, stays connected |
| `congested-wifi` | 3 Mbit / 40 ms ± 60 ms jitter / 5% burst loss | resolution oscillates, no disconnect |
| `lossy-uplink` | 1% down / 12% up loss | remote sees NACK/PLI storm; recovers < 5 s |
| `udp-blocked` | `iptables -A OUTPUT -p udp -j DROP` | falls back to TURN/TCP 443 within 10 s |
| `relay-forced` | `iceTransportPolicy: 'relay'` | connects; candidate-pair type `relay` |
| `flap` | interface down 5 s, up | ICE restart succeeds, media resumes |

**TURN-only and symmetric NAT.** The cheap test injects
`iceTransportPolicy: 'relay'` via a query flag, proving the coturn credentials,
the `/api/ice` endpoint, and the TLS/443 listener all work. The honest test is a
compose topology with two network namespaces behind
`iptables -t nat -A POSTROUTING -j MASQUERADE --random-fully`, producing genuine
symmetric-NAT behavior where srflx candidates are useless — the only topology that
catches a coturn misconfiguration before users do. Assert on the selected
`candidate-pair`: `remoteCandidateId → candidateType === 'relay'`.

### 4.5 Load and soak

**Tooling, honestly scoped.** **k6** (with `k6/ws` or `xk6-websockets`) can hammer
Socket.IO signaling and HTTP/auth and *nothing else* — no media stack, so it
certifies **signaling capacity only**, which is still the first thing that falls
over in the mesh phase. (Socket.IO's Engine.IO handshake needs a small custom
client shim in k6.) For real media load: **Playwright headless-Chromium swarms**
with fake devices (budget ~2–3 participants per CPU core; an 8-core runner tops
out around 20), **Selenium Grid + `jitsi-meet-torture`'s MalleusJitsificus**
(`N` rooms × `M` attendees — the reference OSS harness for this shape),
**`lk load-test --duration 5m --video-publishers 5 --subscribers 500`** for
LiveKit, mediasoup's per-`Worker` `getResourceUsage()` plus a `@roamhq/wrtc` bot
harness for mediasoup, and **testRTC / QualityRTC (Cyara)** commercially when you
need geographically distributed instrumented probes.

| Phase | Load shape | SLO |
|---|---|---|
| Mesh (today) | 20 rooms × 4 peers, 10 min | join success ≥ 99.5%, ICE connect p95 ≤ 3 s |
| + Postgres/Redis/auth | 500 rooms × 4, ramp 0→500 over 5 min | join latency p95 ≤ 1.2 s, 0 signaling errors |
| + SFU | 50 rooms × 20, 30 min | CPU ≤ 0.35 core/participant, freeze rate ≤ 0.5%/min |
| + K8s autoscale | ramp to 2× HPA threshold, hold 15 min | scale-out < 90 s, **no joins dropped during scale** |
| Pre-release | 1 room × 100 (large-room ceiling) | media flows for all, p95 TTFF ≤ 4 s |

Ramp shape everywhere: 20% steady-state warm-up, linear ramp to target, hold ≥ 3×
mean session length, then an **abrupt 100% drop to test teardown** — that is where
socket leaks show.

**Soak.** One 8-hour call, 6 participants, weekly. Run the server with
`node --expose-gc` and `v8.writeHeapSnapshot()` on `SIGUSR2`; snapshot at
t=0/1h/4h/8h and diff retained size of the room and socket maps. Track
`process._getActiveHandles().length`, `io.sockets.sockets.size` (must return to 0
after teardown), and the `nodejs_active_handles` gauge. **Fail on >5% RSS growth
per hour after the first hour.** Include **token expiry mid-call**: issue a
10-minute JWT during a 30-minute call and assert the refresh path keeps signaling
alive without a media renegotiation.

### 4.6 CI/CD pipeline

| Trigger | Jobs |
|---|---|
| **PR** (target < 6 min) | `lint` (server + client), `typecheck` (`tsc --noEmit` over checkJs), `unit+component` (Vitest, matrix node 20/22), `integration` (`node --test server/`), `contract` (events drift), `audit`, **E2E smoke: E1 + E10 only**, deploy preview env |
| **merge to main** | full E2E matrix — `{chromium, firefox} × {1-up, 4-up}`, all `merge`-tier scenarios |
| **nightly** | E2E × all impairment profiles, 12-party, `nightly`-tier scenarios, 30-min soak-lite, coverage trend |
| **pre-release tag** | 8-hour soak, full load certification table, TURN/symmetric-NAT topology suite |

Use `strategy.fail-fast: false` on the E2E matrix and `actions/upload-artifact`
for Playwright traces (`trace: 'retain-on-failure'`) **and the `getStats` JSON
dumps** — a failed media test is undebuggable without the stats timeline.

**Coverage.** `npx c8 --reporter=lcov --reporter=text node --test server/` (or
Node 22's `--experimental-test-coverage`); Vitest with `coverage.provider: 'v8'`.
Honest thresholds:

| Path | Threshold |
|---|---|
| `server/signaling/**`, `server/rooms/**` | 85% lines |
| `client/src/utils/**` and pure logic | 90% |
| hooks | 65% |
| components | 50% |
| `WebRTCManager`, `MediaController`, `ScreenShareController`, `DataChannelHub` | **not enforced** |

Those four are browser-API-bound and their real gate is the E2E tier. List them in
`coverage.exclude` but keep reporting their number so the trend stays visible.

**Event-constant drift (fixes H-6).** `server/signaling/events.js` and
`client/src/constants/events.js` being hand-duplicated is a live production
hazard. **The correct fix is deletion:** move the map to `shared/events.js` and
have both sides import it — Vite resolves `../../shared` fine, and CommonJS can
`require` a JSON file directly. If the module boundary must stay, add a
`node --test` contract test that imports both and `assert.deepStrictEqual`s the
sorted key→value maps, wired into the PR gate. Pair it with `zod` payload schemas
in `shared/` validated on both send and receive, plus a server-side
`unknown_event` counter so drift that escapes CI shows up in Grafana within
minutes.

**Static gates (fixes H-8).** Move to a single root flat `eslint.config.js` with
per-directory overrides so `server/` is finally linted — `eslint-plugin-n` for
Node correctness, `eslint-plugin-security` for the new auth surface. TypeScript
migration without a rewrite: root `tsconfig.json` with
`{ allowJs: true, checkJs: true, noEmit: true, strict: false }`, JSDoc
`@typedef`/`@param` on the manager classes first (they carry the complex state),
then ratchet `strict` per-directory via project references.
`npm audit --audit-level=high`, Dependabot weekly, `dependency-review-action` on PRs.

**Preview environments.** Per-PR Helm release `slime-pr-${PR}` in an ephemeral
namespace sharing a single coturn, torn down on close. Run the E2E smoke with
`PLAYWRIGHT_BASE_URL=https://pr-${PR}.slime.dev` — **this is the only place the
real TURN/TLS/ingress path gets exercised before production.**

### 4.7 Observability as testing in production

At this scale, production *is* your largest test environment.

**Client stats pipeline.** Adopt **`rtcstats`** — the open-source client SDK shims
`RTCPeerConnection` and streams everything `webrtc-internals` sees to your own
collector over WebSocket, with IP anonymisation on by default. Land it in
ClickHouse or S3+Athena keyed by `sessionId`/`peerId` and derive:

- **`qualityLimitationReason` histogram** — sample `outbound-rtp` every 5 s, bucket
  into `none|cpu|bandwidth|other`, chart `qualityLimitationDurations` as a share of
  session time. A rising `cpu` share means ship simulcast/SVC tuning; a rising
  `bandwidth` share is a TURN/routing problem.
- **Freeze rate** — `freezeCount` and `totalFreezesDuration` per minute of decoded
  video. This is the single number that correlates with "the call was bad."
- **Per-session quality score** — 1–5 composite over freeze rate,
  `framesDropped/framesDecoded`, `jitterBufferDelay/jitterBufferEmittedCount`, and
  RTT. Track its **distribution**, not its mean.

**Join-failure funnel.** One counter per stage —
`page_load → token_issued → ws_connected → room_joined → offer_sent →
ice_connected → first_frame_decoded` — tagged by browser, region, and ICE
candidate type. Drop-off between adjacent stages localises an incident in seconds,
and the `ice_connected → first_frame_decoded` gap is your time-to-first-frame SLI.

**Synthetic monitoring.** Run the E2E two-party spec on a cron — every 5 minutes,
from at least three regions, two headless Chromium bots join
`canary-<region>-<ts>` and assert `framesDecoded > 150` and `bytesReceived`
increasing within 15 s. Emit `synthetic_call_success{region}` and
`synthetic_ttff_seconds{region}`; page on two consecutive failures in any region,
warn on one. Run a weekly variant with `iceTransportPolicy:'relay'` so a silently
expired TURN credential or lapsed cert is caught by a robot rather than a
customer. **The canary and E1 are the same code — that reuse is the point.**

---
<a id="part-5--platform"></a>
## Part 5 — Platform: containers, Kubernetes, autoscaling

> **Governing constraint.** Stateless-HTTP autoscaling assumptions break on every
> axis here. A media pod holds a UDP 5-tuple to every participant, cannot be
> moved, cannot be load-balanced at L7, and must not be killed for the length of a
> call. Every decision below follows from that.

### 5.1 Containerization

**Signaling + SPA** — multi-stage, npm workspaces, BuildKit cache mounts:

```dockerfile
# syntax=docker/dockerfile:1.7
FROM node:22-bookworm-slim AS deps
WORKDIR /app
COPY package*.json ./
COPY client/package.json client/
COPY server/package.json server/
RUN --mount=type=cache,target=/root/.npm npm ci --workspaces --include-workspace-root

FROM deps AS client-build
COPY client/ client/
RUN npm run build -w client

FROM node:22-bookworm-slim AS prod-deps
WORKDIR /app
COPY package*.json ./
COPY server/package.json server/
RUN --mount=type=cache,target=/root/.npm npm ci --omit=dev -w server

FROM gcr.io/distroless/nodejs22-debian12:nonroot AS signaling
WORKDIR /app
COPY --from=prod-deps /app/node_modules ./node_modules
COPY server/ ./server/
USER nonroot
CMD ["server/index.js"]
```

**Distroless over alpine:** musl breaks native builds, and alpine's DNS resolver
has historically misbehaved under Socket.IO reconnect storms.

**`tini` is not needed for signaling** — Node 22 as PID 1 handles SIGTERM
correctly given the existing `shutdown()` handlers in `server/index.js`, and there
are no child processes to reap. **`tini` *is* required for the SFU** if you pick
mediasoup, because it forks `mediasoup-worker` C++ subprocesses that zombie
without a reaper: `ENTRYPOINT ["/usr/bin/tini","-g","--"]` (`-g` for process-group
signalling).

`client/dist` should **not** ship in the server image at all — see §5.4.
`.dockerignore`: `node_modules`, `.git`, `client/dist`, `.env*`, `coverage`,
`**/*.md`, `Dockerfile*`, `docker-compose*`.

#### Why the SFU cannot use this model

ICE works by advertising candidate `ip:port` pairs the peer will send to.
Docker/CNI NAT **rewrites the source port**, so the candidate the SFU advertises
is not the port packets arrive on, and ICE connectivity checks fail.

Fixes, in order of preference:

1. `hostNetwork: true`.
2. An explicit **narrow** port range — `--rtc-min-port=40000 --rtc-max-port=40100`,
   or mediasoup `rtcMinPort`/`rtcMaxPort`.
3. `announcedIp` / `listenInfos[].announcedAddress` set to the **node's public
   IP**, injected via `status.hostIP` or IMDS at startup.

**Never publish a wide UDP range through Docker's port mapper** — it spawns a
`docker-proxy` process per port, and 20,000 ports will wedge the host. 100 ports
supports ~100 concurrent WebRTC transports per worker with ICE port muxing; with
`bundle`/mux enabled a single port is technically enough, but a small range aids
per-worker isolation.

**coturn** resists containers for the same reason plus a wider blast radius:
default relay range is 49152–65535/UDP (RFC 8656). Run `network_mode: host`, mount
`turnserver.conf` (the official image takes **no env vars**), and narrow the range
to `min-port=49160 max-port=49300`.

#### docker-compose (dev)

| Service | Image / config | Notes |
|---|---|---|
| `postgres` | `postgres:17-alpine` | healthcheck `pg_isready -U slime` |
| `redis` | `redis:7-alpine` | healthcheck `redis-cli ping` |
| `coturn` | `coturn/coturn` | `network_mode: host`; mounted `turnserver.conf` |
| `sfu` | LiveKit / mediasoup | host net on Linux; on Docker Desktop/Windows use `ports: "40000-40059:40000-40059/udp"` and `ANNOUNCED_IP=127.0.0.1` |
| `signaling` | built from above | `depends_on: {postgres: healthy, redis: healthy, sfu: started}`, healthcheck on `/healthz` |
| `client` | Vite dev | proxy to signaling (already configured in `vite.config.js`) |

**Ship the missing `.env.example` in the same PR** — it closes **H-4** and both
config modules are already designed around it.

### 5.2 Kubernetes: what belongs and what doesn't

#### Signaling — yes, Deployment

HPA on CPU (60%) **and** a custom `socketio_connected_sockets` metric
(~2,000/pod). Sticky sessions are needed only because Socket.IO's default HTTP
long-polling handshake must land on the same pod. Two fixes, do **both**: set
`transports: ['websocket']` client-side (AD-7), and add the Redis adapter so any
pod can serve any socket. Then you need no affinity at all — which matters,
because cookie affinity plus HPA scale-in *guarantees* mass disconnects.

> **Prerequisite: the two in-process `Map`s must move to Redis before a second
> replica is legal.** This is the gate on everything else in Part 5.

#### SFU — a naive Deployment + CPU HPA is actively harmful

It will scale in mid-call and drop rooms. Use:

- **StatefulSet** for stable pod identity (`sfu-0`) so room→node pins survive
  restarts; combined with `hostNetwork` this also yields one-pod-per-node naturally.
- `hostNetwork: true`, `dnsPolicy: ClusterFirstWithHostNet`.
- Dedicated node pool: taint `workload=sfu:NoSchedule` + toleration;
  `podAntiAffinity` **`requiredDuringScheduling`** on `kubernetes.io/hostname` —
  two SFUs cannot share a port range.
- `terminationGracePeriodSeconds: 7200` — sized to **p99 call length**, not to a
  default 30 s.
- `PodDisruptionBudget: maxUnavailable: 0`. This blocks *all* voluntary eviction,
  which is intended: drains are performed by our own controller, never by
  `kubectl drain` or a node upgrade.
- Annotations: `cluster-autoscaler.kubernetes.io/safe-to-evict: "false"` and
  `karpenter.sh/do-not-disrupt: "true"`.
- **No liveness probe that restarts on transient load.** Readiness gates *new room
  placement* only.

#### coturn — DaemonSet on a dedicated pool, or better, plain VMs

It needs hostNetwork, a huge UDP range, a public IP, and near-zero orchestration.
Kubernetes contributes nothing and costs you a CNI in the path. **Recommendation:
2–3 VMs per region behind latency-based DNS, managed by Terraform + cloud-init.**
Revisit only if you already run a mature cluster.

#### Postgres / Redis — managed

RDS/Cloud SQL and ElastiCache/Memorystore. CloudNativePG is genuinely good, but a
team that has no Dockerfile today should not own Postgres failover. Redis here is
a cache/pubsub/presence store, **not a system of record** — accept at-most-once
semantics and design rooms to rebuild from Postgres.

#### Ingress

`ingress-nginx` is on an announced wind-down path; for a greenfield 2026 cluster
use **Gateway API via Envoy Gateway** or the cloud provider's implementation.
Terminate TLS at the edge, set read/idle timeouts to 3600 s for the WS route, and
pin `Connection`/`Upgrade` passthrough.

**Critically: L7 ingress carries signaling only.** Media never traverses it — it
goes direct to node IPs, or to an L4 NLB with UDP listeners, which adds a hop and
breaks source-IP-based ICE diagnostics.

### 5.3 Autoscaling that actually works

CPU is the wrong SFU signal, because forwarding is memcpy-and-send: a node can sit
at 35% CPU and 95% NIC. **Scale on the max of normalized bandwidth and participant
count, per pod — never the fleet average.** One saturated node is an outage
regardless of what the mean says.

```yaml
apiVersion: keda.sh/v1alpha1
kind: ScaledObject
metadata: {name: sfu}
spec:
  scaleTargetRef: {kind: StatefulSet, name: sfu}
  minReplicaCount: 3
  maxReplicaCount: 60
  pollingInterval: 15
  cooldownPeriod: 900
  advanced:
    horizontalPodAutoscalerConfig:
      behavior:
        scaleUp:
          stabilizationWindowSeconds: 0
          policies: [{type: Percent, value: 100, periodSeconds: 60}]
        scaleDown:
          stabilizationWindowSeconds: 1800
          policies: [{type: Pods, value: 1, periodSeconds: 900}]
  triggers:
    - type: prometheus
      metadata:
        serverAddress: http://prometheus.monitoring:9090
        query: |
          100 * max(
            max by (pod)(rate(sfu_egress_bytes_total[2m])*8) / 6.0e9
            or max by (pod)(sfu_participants) / 450
          )
        threshold: "65"
```

Note the asymmetry: `scaleUp` has a **zero** stabilization window and may double;
`scaleDown` has a **30-minute** window and removes at most one pod per 15 minutes.

#### Scale-down is the hard half

KEDA can only pick which replica index dies; it cannot know a call is in progress.
The correct pattern is an **operator-driven drain**:

1. Controller marks node `accepting_new_rooms=false`; exports `sfu_draining 1`.
2. Room-placement service stops selecting it. **Existing rooms are untouched.**
3. Poll `sfu_rooms{pod=X} == 0`, or hit a hard deadline (2 h) and force-migrate
   stragglers with an in-app "reconnecting…" flow.
4. **Only then** scale in / SIGTERM.

#### Room-to-node pinning

A `room-router` (start it inside the signaling process) picks an SFU on room
creation:

- **Filter:** same-region, `accepting_new_rooms`, headroom ≥ expected size × 1.5.
- **Score:** least normalized bitrate; tie-break on fewest rooms, to limit blast
  radius.
- **Persist:** `room_id → sfu_node` to Postgres (`rooms.sfu_node`), cached in
  Redis. Every subsequent joiner reads the pin.

**A live room is never re-placed.** Splitting a room across nodes requires
cascading (mediasoup `PipeTransport`, LiveKit built-in): +1 inter-node stream per
publisher, +30–80 ms latency, and cross-region traffic billed at premium rates.

> **Rule: cascade for geography, never for capacity.**

#### Karpenter / Cluster Autoscaler

With `do-not-disrupt` on SFU pods, set the SFU NodePool to
`consolidationPolicy: WhenEmpty`, `consolidateAfter: 30m`, and a long
`expireAfter`. Otherwise Karpenter's bin-packing consolidation will try to
relocate 45-minute calls.

#### Capacity math

*Assumptions:* 8-person rooms; VP8/H.264 simulcast 180p/360p/720p ≈ 2.2 Mbps
published per participant; ~500 kbps average selected layer; 7 consumers each ⇒
**~3.5 Mbps egress per participant**; no transcoding.

mediasoup's ~500 consumers/worker is a **ceiling, not a target** — budget 350. A
16 vCPU node = 16 workers ≈ 5,600 consumers ≈ 800 participants on CPU — but
800 × 3.5 Mbps = **2.8 Gbps**. On a 10 Gbps node CPU binds first; on a 1 Gbps node
you cap at ~250.

**Plan 450 participants per 16 vCPU / 10 Gbps node at 65% target utilization
— roughly 28 participants per vCPU.**

Recording/compositing is **10–20× more CPU-expensive per stream than forwarding**
— never co-locate egress workers on SFU nodes.

### 5.4 Networking and edge

Media must terminate within ~50 ms RTT of the user; beyond ~150 ms one-way is
audibly bad. Deploy SFU pools per region (start: us-east, eu-central, ap-south),
route with latency-based DNS (Route 53 LBR / Cloudflare geo-steering) or anycast
for the signaling API, and let the room-router place by the **creator's** region,
cascading only when participants genuinely span continents.

**UDP load-balancer reality:** cloud NLBs support UDP but add a hop, hide client
IPs (breaking ICE diagnostics and per-IP abuse limits), and idle-timeout UDP flows
aggressively. Most production WebRTC exposes **SFU node public IPs directly**. Do
it safely: no other listener on the box; security group restricted to exactly the
RTC range + ICE/TCP fallback port; per-IP connection rate limits at the SFU;
ephemeral room-scoped JWTs with short TTL; and node IPs discovered via the
signaling API rather than DNS, so a compromised node can be pulled in seconds.

**Split static from signaling.** Today one process serves both — an outage in one
takes out the other, and the SPA gets no edge caching. Move `client/dist` to
S3+CloudFront or Cloudflare Pages with immutable hashed assets
(`max-age=31536000`) and `no-cache` on `index.html`. The signaling process then
serves only `/api`, `/healthz`, and the WS upgrade.

**Firewall table:**

| Port | Proto | Component | Source |
|---|---|---|---|
| 443 | TCP | CDN / Gateway | `0.0.0.0/0` |
| 80 | TCP | Gateway (ACME + redirect) | `0.0.0.0/0` |
| 3000 | TCP | signaling | Gateway SG only |
| 40000–40100 | UDP | SFU | `0.0.0.0/0` |
| 7881 | TCP | SFU ICE/TCP fallback | `0.0.0.0/0` |
| 3478 | TCP+UDP | coturn STUN/TURN | `0.0.0.0/0` |
| 5349 | TCP+UDP | coturn TURNS/DTLS | `0.0.0.0/0` |
| 49160–49300 | UDP | coturn relay | `0.0.0.0/0` |
| 5432 / 6379 | TCP | Postgres / Redis | app SG only |
| 9090 / 9100 | TCP | Prometheus / node_exporter | monitoring SG |
| 22 | TCP | SSH | **closed** — use SSM / Tailscale |
| cascade range | UDP | SFU↔SFU | SFU SG only |

### 5.5 Observability & SRE

**Metrics.** Prometheus (Agent mode → Mimir/Grafana Cloud if you don't want to run
TSDB storage) + Grafana, `node_exporter`, and the SFU's native exporter. LiveKit
exposes Prometheus natively; mediasoup requires scraping `getStats()` on an
interval and exporting **per-worker** gauges — pod-average CPU hides a single
pegged worker, which is a real outage mode.

Dashboards that matter:

1. **Per-node saturation** — egress bps vs NIC, per-worker CPU, participants, rooms.
2. **Call quality** — packet loss, jitter, RTT, NACK/PLI rate, bitrate downgrades/min.
3. **Funnel** — join attempts → token issued → transport connected → first remote frame.
4. **TURN** — relay ratio, allocations, bytes relayed.

Alerts: node egress > 70% NIC for 5 m; any mediasoup worker > 80% CPU for 2 m; ICE
failure rate > 3% over 10 m; **TURN relay ratio > 25% over 15 m** (normal is
8–15%; a spike means UDP is being blocked or STUN broke); join p95 > 4 s for 10 m;
SFU pods Pending > 3 m; Postgres replica lag > 10 s.

**Logs.** Replace `server/utils/logger.js` with **pino v9** + `pino-http`. Child
loggers bound to `{roomId, sessionId, participantId, sfuNode}`; redact
`req.headers.authorization` and token fields. Ship via Grafana Alloy → Loki. Info
level for join/leave/ICE state transitions; 1% sampling for RTP stat lines.

**Tracing.** OpenTelemetry Node SDK auto-instrumenting HTTP, `pg`, `ioredis`;
propagate `traceparent` through the Socket.IO handshake `auth` payload into SFU
signaling. The honest limit: **you cannot trace RTP.** Spans end at "transport
connected." Trace the control plane (join → auth → room lookup → SFU allocate →
createTransport → produce/consume); treat the media plane as metrics-only time
series.

**SLOs (30-day windows):**

| SLI | Target | Monthly error budget |
|---|---|---|
| Join success rate | 99.5% | 5,000 failures / 1M joins |
| p95 time-to-first-remote-frame | ≤ 2.5 s (p99 ≤ 5 s) | — |
| Signaling availability | 99.9% | 43 min |
| SFU media availability | 99.95% | 21 min |
| Unexpected call drop rate | < 0.5% | — |
| Participant-minutes with loss < 1% | ≥ 99% | — |

**Runbooks worth writing:** SFU node OOM (worker RSS growth → identify room,
force-migrate, capture heap); TURN saturation (relay ratio spike — is it a
corporate-network event or a broken STUN candidate?); Redis failover (adapter
reconnect storm, presence rebuild from Postgres); and **mass reconnect /
thundering herd** — the single most likely real incident. Mitigate with
exponential backoff **plus jitter** client-side, a server-side join admission
queue, and pre-warmed SFU capacity *before* announcing recovery.

### 5.6 Cost model

Per participant-minute: 3.5 Mbps × 60 s = **0.0263 GB egress**.

| | 100 concurrent | 1,000 | 10,000 |
|---|---|---|---|
| Participant-min/mo (8h × 22d) | 1.06M | 10.6M | 106M |
| Egress volume | 28 TB | 278 TB | 2.78 PB |
| **AWS egress @ $0.09/GB** | **$2,500** | **$25,000** | **$250,000** |
| Hetzner/OVH egress (20 TB incl./node) | $0 | $0 | ~$2,600 |
| Compute (self-host, low-egress cloud) | $260 | $780 | $5,200 |
| TURN (~12% relayed, adds ~15% traffic) | $60 | $200 | $1,200 |
| Postgres + Redis (managed) | $150 | $400 | $900 |
| Recording storage (1.1 GB/room-hr, S3+IA) | $25 | $250 | $2,500 |
| **Self-host total (non-AWS, infra only)** | **~$500** | **~$1,600** | **~$12,400** |
| LiveKit Cloud @ $0.0005/min | $530 | $5,280 | $53,000 |
| Daily.co @ $0.004/min | $4,240 | $42,240 | $424,000 |

Two conclusions:

1. **AWS/GCP list-price egress alone ($0.00236/participant-min) is ~5× LiveKit
   Cloud's all-in price.** Self-hosting media on AWS at list rates is economically
   indefensible. If you self-host, host on Hetzner, OVH, or a negotiated-egress
   provider — or at minimum a committed-use egress contract.
2. Once you charge a half-FTE SRE (~$8k/mo loaded) against self-hosting, the
   **break-even against LiveKit Cloud sits around 40–60M participant-minutes/month
   (~4,000–6,000 sustained concurrent).**

### 5.7 Environments & deployment

**Environments.** Local docker-compose → PR preview (client + signaling only,
schema-per-PR in a shared Postgres, Redis key prefix per PR, pointing at the
*shared staging* SFU and TURN) → staging (full stack, one SFU node, real coturn,
prod-shaped config) → prod.

*Isolated per env:* Postgres schema, Redis keyspace, room namespace, JWT signing
key. *Shared below staging:* SFU/TURN fleets and the observability stack. **Do not
give each PR its own SFU node** — the cost and port collisions aren't worth it.

**Deploying stateful media.** Rolling updates and blue/green both assume
interchangeable replicas. They are not. What works:

1. Version rooms (`rooms.sfu_version`).
2. Route new rooms to the new node pool.
3. Flip `accepting_new_rooms=false` on the old pool.
4. Wait for natural drain.
5. Delete.

**A full SFU rollout takes hours by design.** The signaling tier can do ordinary
rolling updates **only after** room state lives in Redis — today a deploy kills
every call. Put media-behavior changes (codec preferences, simulcast layers,
bandwidth estimator tuning) behind flags (OpenFeature + flagd, or Unleash) so
rollback doesn't require a drain cycle.

**IaC.** **Terraform/OpenTofu** for cloud primitives (VPC, node pools, RDS,
ElastiCache, DNS, security groups) — the provider ecosystem is decisive and this
team is small. **Helm** for manifests, not Kustomize: LiveKit, CloudNativePG,
KEDA, and Prometheus all publish charts, and reimplementing them in Kustomize is
pure cost; use Kustomize only as a post-render overlay for per-env patches.
**ArgoCD** over Flux — for a 2–4 person team the sync UI and drift visualization
are worth more than Flux's cleaner CRD model.

---
<a id="part-6--phased-delivery-plan"></a>
## Part 6 — Phased delivery plan

Six phases. Each has a **single goal**, hard **exit criteria**, and a **testing
gate** that must pass before the next phase starts. Estimates assume 2–3
engineers.

**The ordering is not negotiable in two places:**

1. **P0 before everything.** The signaling correctness fixes (§3.5) are bugs in the
   product shipping today *and* prerequisites for correct SFU behavior. Perfect
   negotiation and candidate queueing matter just as much against an SFU as
   against a peer. Building an SFU on top of broken negotiation means debugging
   both at once.
2. **P1 before P3.** Room state must leave process memory before a second replica
   is legal. Every autoscaling idea in Part 5 is blocked on it.

---

### P0 — Stop the bleeding

**Goal:** the code is safe to leave alone overnight, and the demo that exists
actually works reliably.
**Duration:** 1–2 weeks. **Blocking:** everything.

| # | Task | Fixes | Est. |
|---|---|---|---|
| P0.1 | **`git add -A && git commit`.** The entire working tree is untracked; `HEAD` deleted all code. Branch, commit, push to a remote. | H-1 | 30 min |
| P0.2 | Add `build` + `start` scripts to the root `package.json` so the documented Quick Start works | H-2 | 30 min |
| P0.3 | Delete or rewrite `STAGES.md` and `README_SETUP.md` — they document a Next.js/TypeScript/`ws` app that does not exist and will mislead every new contributor | H-3 | 2 h |
| P0.4 | Add `.env.example` covering every var both config modules read; add `assets/logo.png` or drop the README reference | H-4 | 1 h |
| P0.5 | **Room-scoped relay check** — assert `to` shares the sender's room before forwarding | **S-1** | 2 h |
| P0.6 | Replace `validators.js` with Zod schemas; `roomId` regex + `.strict()`; reject rather than truncate | **S-5** | 4 h |
| P0.7 | `CORS_ORIGINS` defaults to `http://localhost:5173`, not `*`; explicit allowlist in prod | S-3 | 1 h |
| P0.8 | `rate-limiter-flexible` (memory store is fine for one process) on joins + signaling frames + DataChannel size cap | S-4 | 1 d |
| P0.9 | **ICE candidate queueing** — per-peer `pendingCandidates[]`, flushed after `setRemoteDescription` | **C-2** | 1 d |
| P0.10 | **Perfect negotiation** — polite/impolite by id comparison, offers driven by `onnegotiationneeded` | **C-6**, unblocks C-3 | 1–2 d |
| P0.11 | **ICE restart on `disconnected`** — 8–10 s timer, `restartIce()`, teardown only after 2 failed restarts | **C-1** | 1 d |
| P0.12 | **Pre-create transceivers at join** (`sendrecv` audio + video), `replaceTrack()` real tracks in | **C-4** | 4 h |
| P0.13 | `bundlePolicy: 'max-bundle'`, `rtcpMuxPolicy: 'require'` | S3 | 15 min |
| P0.14 | `pagehide` + `sendBeacon` leave; `room:join` ack to close the roster race | S2 | 4 h |
| P0.15 | **`GET /api/ice`** minting HMAC-SHA1 ephemeral TURN credentials; delete `VITE_TURN_*` | **S-6** | 4 h |
| P0.16 | Install Vitest + RTL in `client/`; add `test` script; make `roomUrl.test.js` run | H-5 | 2 h |
| P0.17 | Move the event map to `shared/events.js`, imported by both sides; add a drift contract test | H-6 | 4 h |
| P0.18 | Root flat ESLint config covering `server/` too | H-8 | 2 h |
| P0.19 | GitHub Actions: lint + unit + integration on PR | — | 4 h |
| P0.20 | Dockerfile + `docker-compose.yml` (signaling, coturn, client) | — | 1 d |

**Testing gate:** server suite still 11/11 green plus ~20 new integration tests
covering relay authorization, candidate queueing, and glare. Client Vitest runs.
E2E smoke (E1, E10) green in CI. Manual: force a WiFi drop mid-call and confirm
the call *recovers* instead of dying.

**Exit criteria**
- [ ] Code is committed and pushed
- [ ] A fresh clone → `npm install` → `npm run dev` works first try
- [ ] All six S-class findings closed
- [ ] C-1, C-2, C-4, C-6 closed with regression tests
- [ ] CI is green on PRs

---

### P1 — Make it multi-instance

**Goal:** kill any pod, lose nothing. Room state, identity, and durable data leave
process memory.
**Duration:** 3–4 weeks. **Blocks:** P3 entirely.

| Workstream | Tasks |
|---|---|
| **Redis roster** | Reimplement `RoomManager` against the §2.1 key schema. Atomic join/leave via Lua. `@socket.io/redis-streams-adapter`. Leader-elected reaper on a 30 s sweep. |
| **Reconnect** | Client-generated `participantId` in `sessionStorage` as the map key; `socket.id` becomes a mutable transport handle; `room:join` with a known id **replaces** rather than adds; 10 s grace before `peer:left`. **Fixes C-5.** |
| **Transport** | `transports: ['websocket']` on both sides (AD-7); polling behind an env flag. |
| **Postgres** | Neon + Drizzle. Ship the §2.2 schema. Migration chain runs against an empty branch in CI. |
| **Auth** | better-auth; `io.use()` JWT verification; guest tokens with room-scoped `aud`; mid-call refresh with a 5-min grace window. |
| **Authorization** | `can(role, action)` table; host/cohost roles; knock as the default access mode. |
| **Hardening** | Rate limits move to the Redis-backed store. Audit log writes. |
| **Ops** | pino replaces `utils/logger.js`; `/metrics` endpoint; `/readyz` checks Redis + PG. |
| **Edge** | Split `client/dist` to a CDN; the server stops serving static files. |

**Testing gate:** integration suite extended to run **two server instances**
against one Redis, asserting cross-instance fanout, roster consistency, and reaper
correctness. E12 (refresh-and-rejoin, no ghost tile) must pass. Load: 500 rooms ×
4, ramp 0→500 over 5 min, join p95 ≤ 1.2 s, zero signaling errors. Soak-lite:
30 min, confirm `io.sockets.sockets.size` returns to 0.

**Exit criteria**
- [ ] Two signaling replicas serve one room correctly
- [ ] `kubectl delete pod` (or `docker kill`) during a call → clients reconnect and rejoin without a refresh
- [ ] Zero ghost participants after a 30-minute chaos run
- [ ] Authenticated + guest join both work; unauthenticated socket is rejected at handshake

---

### P2 — Media plane: SFU

**Goal:** rooms scale past 4. Uplink becomes constant with respect to N.
**Duration:** 5–8 weeks. **Depends on:** P0 (negotiation correctness).

| Workstream | Tasks |
|---|---|
| **SFU** | Stand up LiveKit (see §1.4 for Cloud-vs-self-host). `POST /api/room/token` minting `AccessToken` JWTs. |
| **Client migration** | Delete `webrtcManager.js`, `peerConnectionFactory.js`, `peerRegistry.js`, `screenShareController.js`, `dataChannelHub.js`. Re-implement the same **EventBus topics** on top of LiveKit's `Room` — the plugin and hook layers should not need to change. |
| **Simulcast** | The §3.2 three-layer ladder; `contentHint` on screen share; `setCodecPreferences` ordering. |
| **Adaptive quality** | `adaptiveStream` + `dynacast`; subscription policy table from §3.3; `IntersectionObserver` on tiles. |
| **Screen share** | Publish as a **second track**, not a `replaceTrack()` swap. **Fixes C-8.** |
| **Presence** | Publish mute/camera state as participant metadata so peers get an indicator. **Fixes C-7.** |
| **Telemetry** | `getStats()` sampled every 2 s; `rtcstats` collector; ship on `pagehide`. **Fixes H-7.** |
| **UI** | Grid beyond 4 tiles — pagination or windowing (`TanStack Virtual`) at >12 participants; pinned/active-speaker layout. `MeetScreen.jsx`'s hardcoded `grid-4` goes. |
| **Congestion** | The four-tier degradation ladder from §3.3. |

**Testing gate:** E2 at N = 4, 8, 12. E8/E9 (screen share, including late-joiner
catch-up). Impairment profiles `3g-mobile` and `congested-wifi` must degrade
gracefully without disconnecting. Load: 50 rooms × 20 for 30 min, CPU ≤ 0.35
core/participant, freeze rate ≤ 0.5%/min. Unit: the encoding-ladder selection
table (~30 cases).

**Exit criteria**
- [ ] 20-participant room is stable for 30 minutes
- [ ] Publisher uplink is flat as N grows from 4 → 20
- [ ] Safari participants work on the simulcast-H.264 path
- [ ] Screen share and camera visible simultaneously
- [ ] Per-session quality score is being collected in production

> **Note:** shipping the SFU forfeits the free DTLS-SRTP end-to-end encryption the
> mesh had. Update any marketing claim in the same PR. See §2.8.

---

### P3 — Scale & operate

**Goal:** the system absorbs a 10× traffic spike without a human, and sheds
capacity without dropping a call.
**Duration:** 4–6 weeks. **Depends on:** P1.

| Workstream | Tasks |
|---|---|
| **Kubernetes** | Signaling Deployment + HPA. SFU StatefulSet on a tainted, dedicated pool with `hostNetwork`, `PDB maxUnavailable: 0`, `terminationGracePeriodSeconds: 7200`, `safe-to-evict: false`. |
| **Room router** | Placement service inside signaling: filter → score → pin `rooms.sfu_node`. Cascade for geography only. |
| **Drain controller** | `accepting_new_rooms` flag, `sfu_draining` metric, poll-to-zero with a 2 h deadline and a force-migrate path. |
| **KEDA** | The §5.3 `ScaledObject`: fast scale-up, 30-min stabilization on scale-down, max 1 pod per 15 min. |
| **TURN** | Self-hosted coturn on 2–3 VMs per region via Terraform + cloud-init; TLS on 443; `denied-peer-ip` blocks. |
| **Observability** | Prometheus + Grafana; the four dashboards; the seven alerts; OTel across the control plane; Loki. |
| **Synthetics** | 5-minute canary calls from 3 regions; weekly relay-forced variant. |
| **IaC/GitOps** | Terraform for cloud primitives, Helm charts, ArgoCD. |
| **Deploy** | Version-and-drain rollout for the SFU pool; feature flags for media-behavior changes. |

**Testing gate:** ramp to 2× the HPA threshold and hold 15 min — scale-out < 90 s
and **zero joins dropped during scale**. Kill a signaling pod under load: clients
recover. Drain an SFU node with live rooms: **no call drops**, node terminates only
after the last room ends. Chaos: Redis failover during a call.

**Exit criteria**
- [ ] Scale-out and scale-down both verified under load
- [ ] SFU drain completes with zero dropped calls
- [ ] All six SLOs instrumented with error budgets in Grafana
- [ ] Four runbooks written, and the thundering-herd one rehearsed
- [ ] TURN relay ratio visible and under 25%

---

### P4 — Product surface

**Goal:** the feature set a paying customer expects.
**Duration:** ongoing. **Depends on:** P1 (data), P2 (media).

| Feature | Notes |
|---|---|
| Recording | LiveKit Egress → S3/R2. Consent capture **before** the first byte (§2.8). `recordings` rows + retention job. Egress workers on their own nodes — 10–20× the CPU of forwarding. |
| Chat history | Persist to `chat_messages`; `GET /api/meetings/:id/chat?after=` for late joiners. Removes the current "no history" limitation. |
| Moderation | Knock/admit, lock room, kick, ban, mute-others, end-for-all — all gated by the §2.5 permission matrix, all audit-logged. |
| Scheduled meetings | `scheduled_meetings` + RFC 5545 recurrence; calendar invites. |
| Recording playback | Presigned 5-min URLs; never proxy bytes. |
| Compliance | DSAR export/erasure endpoints; retention jobs; partition drops. |
| Accessibility | Captions, keyboard navigation, focus management, screen-reader labels on tiles and controls. |

**Testing gate:** E16 (kick/ban) and E17 (recording start/stop, duration ±2 s).
Retention job tested against a seeded expired dataset. DSAR erasure verified not to
cascade-delete shared meetings.

---

### P5 — Deferred / conditional

Do **not** start these speculatively. Each has an explicit trigger.

| Item | Trigger | Cost |
|---|---|---|
| **E2EE (SFrame + MLS)** | A customer contractually requires it | ~1 quarter; breaks recording, transcription, server-side effects; Safari/Firefox degrade |
| **Multi-region cascading** | Sustained cross-continent rooms | +30–80 ms, premium egress |
| **AV1 / VP9 K-SVC tuning** | `qualityLimitationReason: cpu` share is rising in production | Weeks; gated on the telemetry from P2 |
| **Self-hosted LiveKit OSS migration** | Crossing ~40–60M participant-min/month (§5.6) | Migration is a config change; the ops burden is the real cost |
| **Full TypeScript migration** | Continuous | Start with `checkJs` in P0; ratchet `strict` per directory |
| **MCU / server-side compositing** | Broadcast or livestream output required | Very high CPU; a different product |

---

<a id="part-7--risk-register"></a>
## Part 7 — Risk register

| ID | Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|---|
| R-1 | **Working tree is uncommitted.** One `rm -rf` destroys the project. | High | Catastrophic | P0.1, first task, today |
| R-2 | **SFU migration rewrites the entire client media layer.** Scope creep swallows P2. | High | High | The EventBus seam is the contract — re-implement the same topics; plugins/hooks/components must not change. Timebox and measure against that. |
| R-3 | **Self-hosting media on AWS at list egress is ~5× LiveKit Cloud.** A "cost-saving" self-host decision costs more. | Medium | High | §5.6. Price egress *before* choosing. Self-host only on flat-rate bandwidth. |
| R-4 | **Autoscaling drops live calls.** Naive HPA on the SFU scales in mid-meeting. | High if unaddressed | Severe | PDB `maxUnavailable: 0`, `safe-to-evict: false`, drain controller, 30-min scale-down stabilization (§5.3) |
| R-5 | **Thundering herd on recovery.** Mass reconnect after an incident re-kills the fleet. | Medium | Severe | Client backoff **with jitter**, server-side admission queue, pre-warm before announcing recovery |
| R-6 | **Redis becomes a system of record by accident.** Its loss then means data loss. | Medium | High | Rooms must be rebuildable from Postgres; accept at-most-once on Redis |
| R-7 | **E2EE claimed after the SFU lands.** DTLS-SRTP end-to-end is silently lost. | Medium | Legal/reputational | Update claims in the same PR as the SFU (§2.8, P2 exit note) |
| R-8 | **TURN cost blowout.** Relay ratio spikes on corporate networks; Twilio-class pricing exceeds the SFU bill. | Medium | Medium | Alert at >25% relay ratio; IPv6; wide SFU UDP range; Cloudflare TURN then self-host |
| R-9 | **Event-constant drift** between the hand-duplicated client and server maps breaks signaling silently. | Medium | High | Delete the duplication (`shared/`), contract test, `unknown_event` counter (P0.17) |
| R-10 | **Migration discipline slips** and the schema half-migrates. | Medium | High | Forward-only, three-deploy `NOT NULL` pattern, full chain in CI on every PR (§2.3) |
| R-11 | **E2E suite becomes flaky** and gets disabled. | High | High | Assert on state sequences and monotonic `getStats`, never wall-clock; fail-fast on terminal states; keep E2E off the PR path except the two-test smoke |
| R-12 | **Recording consent gap** in a two-party-consent jurisdiction. | Low | Legal | Consent captured before the first byte; persistent indicator; `consent_captured` gate |
| R-13 | **mediasoup chosen without prior experience**, adding 4–8 weeks. | Low (if this doc is followed) | High | §3.1 — do not pick mediasoup unless someone has shipped it |
| R-14 | **Safari** lacks SVC and lags on codecs; a VP9/AV1-first plan strands users. | High | Medium | Simulcast-H.264 is the baseline; SVC is opportunistic (AD-4) |
| R-15 | **Docs drift again.** `STAGES.md` already describes a nonexistent app. | High | Medium | Delete rather than update; keep the README's Quick Start under CI verification |

---

## Appendix A — Defect-to-phase traceability

| Finding | Phase | Task |
|---|---|---|
| S-1 cross-room relay | P0 | P0.5 (also eliminated by construction in P2) |
| S-2 no auth | P1 | Auth workstream |
| S-3 CORS `*` | P0 | P0.7 |
| S-4 no rate limiting | P0 → P1 | P0.8, then Redis-backed |
| S-5 room id validation | P0 | P0.6 |
| S-6 TURN creds in bundle | P0 | P0.15 |
| C-1 `disconnected` fatal | P0 | P0.11 |
| C-2 ICE queueing | P0 | P0.9 |
| C-3 no `onnegotiationneeded` | P0 | P0.10 |
| C-4 join-before-camera | P0 | P0.12 |
| C-5 reconnect dead end | P0 → P1 | P0.14 partial; full fix in P1 |
| C-6 no perfect negotiation | P0 | P0.10 |
| C-7 remote mute not signaled | P2 | Presence workstream |
| C-8 screen share kills camera | P2 | Second-track publish |
| H-1 nothing committed | P0 | P0.1 |
| H-2 broken Quick Start | P0 | P0.2 |
| H-3 docs describe another app | P0 | P0.3 |
| H-4 missing files | P0 | P0.4 |
| H-5 client tests can't run | P0 | P0.16 |
| H-6 duplicated event map | P0 | P0.17 |
| H-7 no `getStats()` | P2 | Telemetry workstream |
| H-8 server unlinted | P0 | P0.18 |
