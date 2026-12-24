# Orbit — Final-Year Real-Time Messaging Project

Orbit is a browser-based messaging system built with vanilla HTML/CSS/JavaScript, Node.js, Express, PostgreSQL and Socket.IO. The implementation deliberately keeps the existing stack and demonstrates the separation between a REST API (identity, conversation discovery and history) and a real-time event channel (live messages, typing and presence).

## Architecture

```text
Browser
 ├─ REST /api ────────────────┐
 └─ Socket.IO (JWT handshake) ├── Express + HTTP server
                              │    ├─ Auth routes
                              │    ├─ Conversation routes
                              │    └─ Socket event handlers
                              └──────── PostgreSQL
```

### Responsibilities
- **REST:** registration, login, current-user lookup, direct-conversation creation, conversation list and paginated message history.
- **Socket.IO:** authenticated connection, authorized room membership, live message delivery, typing indicators and presence notifications.
- **PostgreSQL:** durable users, conversations, participants, messages, attachments, receipts and blocks.
- **Client:** renders persisted history and live events, handles reconnects and de-duplicates messages by database ID.

## Implemented capabilities

- Responsive landing, registration, login and inbox screens.
- Password hashing with bcrypt and JWT-protected API routes.
- PostgreSQL persistence and parameterized SQL.
- Membership checks for REST history and Socket.IO room joins/sends.
- Socket.IO JWT authentication in `socket.handshake.auth.token`.
- Authorized conversation rooms (`conversation:<UUID>`).
- Acknowledged `message:send` event with server-side validation and throttling.
- Idempotency key (`clientMessageId`) backed by a partial unique database index.
- Live message broadcasting and client-side duplicate suppression.
- Typing start/stop events.
- Online/offline presence events and last-seen updates.
- Reconnection and automatic rejoining of the active conversation.
- REST fallback when Socket.IO is disconnected.
- Helmet, CORS allow-list, request-size cap and auth route rate limiting.

## Requirements

- Node.js 18 or newer
- PostgreSQL 13 or newer
- A modern browser
- A local static web server for `frontend/` (VS Code Live Server is sufficient)

## Local setup

1. Create a PostgreSQL database named `messaging_app`.
2. Run `database/schema.sql` against that database for a fresh installation.
3. For an existing Orbit database, run `database/migrations/001_message_idempotency.sql` instead. Do not run both schema setup and migration unnecessarily.
4. In `backend/`, install packages:

   ```bash
   npm install
   ```

5. Copy `backend/.env.example` to `backend/.env` and set:
   - `DATABASE_URL`
   - `CLIENT_ORIGIN` to the exact origin serving the frontend
   - `JWT_SECRET` to a cryptographically random secret of at least 32 characters
6. Start the backend:

   ```bash
   cd backend
   npm run dev
   ```

7. Serve the `frontend/` folder with Live Server. Make sure its exact origin (including scheme and port) is in `CLIENT_ORIGIN`.
8. Open the frontend, register two test accounts in separate browser profiles, and create a direct conversation.

The frontend defaults to `http://localhost:5000/api`. To use another backend URL, set this before the app scripts load:

```js
localStorage.setItem("orbit_api", "https://your-api.example.com/api");
```

For production, configure this through a build-time environment/configuration file rather than relying on a console command.

## Socket.IO client integration

The Socket.IO browser client is loaded in `frontend/chat.html` before `socket.js` and `chat.js`. `socket.js` creates one connection and sends the JWT through the Socket.IO authentication payload:

```js
const socket = io(API.base.replace(/\/api\/?$/, ""), {
  auth: { token: API.token() },
  transports: ["websocket", "polling"],
  reconnection: true
});
```

Do not put the JWT in a query string. Query strings are more likely to appear in logs and monitoring systems.

### Event contract

| Direction | Event | Payload / result |
|---|---|---|
| Client → server | `conversation:join` | `{ conversationId }`, acknowledgement `{ ok }` |
| Client → server | `conversation:leave` | `{ conversationId }` |
| Client → server | `message:send` | `{ conversationId, body, clientMessageId }` |
| Server → client | `message:new` | Persisted message object |
| Server → client | `typing:start` | `{ conversationId, userId, username }` |
| Server → client | `typing:stop` | `{ conversationId, userId, username }` |
| Server → all clients | `presence:update` | `{ userId, status: "online" \| "offline" }` |

### Message send lifecycle

1. The client generates a UUID `clientMessageId`.
2. It emits `message:send` with the active conversation ID and body.
3. The server validates the payload and checks active conversation membership.
4. PostgreSQL persists the message using the idempotency key.
5. The server broadcasts `message:new` to the authorized conversation room.
6. The server acknowledges the sender with the persisted message.
7. The client de-duplicates the broadcast and acknowledgement using the database message ID.

A Socket.IO acknowledgement is not a replacement for database persistence. In this implementation, the server acknowledges only after the insert succeeds.

## API endpoints

- `POST /api/auth/register`
- `POST /api/auth/login`
- `GET /api/auth/me` (Bearer token)
- `GET /api/conversations` (Bearer token)
- `POST /api/conversations/direct` with `{ "username": "..." }`
- `GET /api/conversations/:id/messages` (Bearer token)
- `POST /api/conversations/:id/messages` with `{ "body": "..." }` (Bearer token)
- `GET /api/health`

## Verification checklist

Test with two separate accounts and browser sessions:

1. Register and log in as two different users.
2. Create a direct conversation from account A to account B.
3. Open the same conversation as account B.
4. Send a message from A; verify it appears in B without refreshing.
5. Send a message from B; verify it appears in A.
6. Open DevTools → Network → WS and inspect the Socket.IO connection and event frames.
7. Refresh either browser; verify history is loaded from PostgreSQL.
8. Disconnect the network briefly and reconnect; verify the socket reconnects and rejoins the active room.
9. Attempt to join a conversation as a non-participant; the server must reject it.
10. Try an empty or oversized message; the server must reject it.
11. Type in one browser; verify the other browser receives a typing indicator.
12. Log out; verify the socket disconnects and the protected chat page redirects on the next load.

## Final-year engineering work still recommended

This is a stronger academic prototype, not a production-certified messaging platform. For a defensible final-year submission, document and implement the next items in deliberate phases:

### Phase 1 — correctness and automated testing
- Unit tests for validation and authorization rules.
- Integration tests using a disposable PostgreSQL database.
- Socket.IO integration tests for authentication, room access, message persistence, acknowledgements, typing and reconnect behavior.
- Fix direct-conversation creation races with a transaction-safe `INSERT ... ON CONFLICT` strategy.
- Cursor-based message pagination using `(created_at, id)` rather than timestamp-only pagination.

### Phase 2 — security and account lifecycle
- Refresh-token rotation, session revocation and logout-all-sessions.
- Email verification and password reset.
- Stronger login abuse protection and account lockout policy.
- Validate attachment MIME types and file signatures; store files outside the web root.
- Consider secure, HttpOnly cookies and a CSRF strategy if moving away from localStorage JWTs.
- Security headers/CSP review and dependency auditing.

### Phase 3 — messaging features
- Read and delivered receipts using the existing `message_receipts` table.
- Message edit/delete policies and audit behavior.
- Group creation, participant roles, invitation and removal workflows.
- Blocking/reporting UX that is enforced consistently in REST and Socket.IO.
- Attachment upload and download authorization.

### Phase 4 — scale and operations
- Redis adapter for multi-instance Socket.IO room fan-out and shared presence.
- Distributed rate limiting; current in-memory socket throttling is per connection and does not coordinate across instances.
- Structured logs, metrics, tracing and health/readiness probes.
- Database migrations, backups, restore drills and retention policies.
- Load tests for concurrent sockets and message throughput.

## Important deployment notes

- Deploy the backend as a persistent Node.js service; Socket.IO needs WebSocket-capable hosting.
- Use HTTPS/WSS in production.
- Set `CLIENT_ORIGIN` to the exact deployed frontend origin, not `*`.
- Never commit `.env`, database credentials or JWT secrets.
- If running multiple backend instances, add a Socket.IO Redis adapter and shared presence/rate-limit storage.
- The current presence event broadcasts to connected clients globally. For a larger system, scope presence to authorized contacts/conversations.
