# Orbit Socket.IO Client Connection Guide

This guide explains how the browser client connects to the Socket.IO server and how to verify the connection.

## 1. Start the backend first

From the `backend` directory:

```bash
npm install
npm run dev
```

Before starting, make sure `.env` contains a valid PostgreSQL `DATABASE_URL`, a 32+ character `JWT_SECRET`, and the frontend origin in `CLIENT_ORIGIN`.

Example local origins:

```env
PORT=5000
CLIENT_ORIGIN=http://127.0.0.1:5500,http://localhost:5500
```

The backend must be running before the frontend can establish a socket connection.

## 2. Load the Socket.IO browser client

In `frontend/chat.html`, these scripts are deliberately ordered:

```html
<script src="./js/api.js"></script>
<script src="https://cdn.socket.io/4.8.1/socket.io.min.js"></script>
<script src="./js/socket.js" defer></script>
<script src="./js/chat.js" defer></script>
```

The CDN script exposes the global `io()` function. `socket.js` wraps it, and `chat.js` consumes the single shared connection. Keep the browser client major version aligned with the server package (`socket.io` 4.x).

## 3. Authenticate the socket

After a user logs in, the API stores the signed JWT in `orbit_token`. The socket sends it in the handshake authentication object:

```js
io(serverOrigin, {
  auth: { token: API.token() }
});
```

The backend verifies this token in `io.use(...)` before accepting the connection. Do not pass the token as a URL query parameter.

## 4. Join an authorized conversation room

When the user opens a conversation, the client emits:

```js
socket.emit("conversation:join", { conversationId }, (result) => {
  if (!result.ok) console.error(result.error);
});
```

The server checks `conversation_participants` before joining `conversation:<id>`. The browser must not be trusted to decide which conversation rooms a user can access.

## 5. Send a message over Socket.IO

The client sends a message with an acknowledgement callback:

```js
socket.timeout(8000).emit("message:send", {
  conversationId,
  body,
  clientMessageId: crypto.randomUUID()
}, (timeoutError, response) => {
  if (timeoutError) {
    // The acknowledgement did not arrive. Do not blindly send a new ID:
    // the first request may already have been committed.
    return;
  }

  if (!response.ok) {
    console.error(response.error);
    return;
  }

  console.log("Persisted message:", response.message);
});
```

The server validates membership and content, saves the message, broadcasts `message:new`, and acknowledges the sender. The `clientMessageId` is an idempotency key, so a retry using the same ID can be recognized by the database.

## 6. Receive messages

```js
socket.on("message:new", (message) => {
  if (message.conversation_id !== activeConversationId) return;
  renderMessageOnce(message);
});
```

A sender receives the broadcast as well as the acknowledgement. De-duplicate by the persisted `message.id`, not by message text or timestamp.

## 7. Handle reconnects

Socket.IO automatically attempts reconnection. When the `connect` event fires, rejoin the active conversation:

```js
socket.on("connect", () => {
  if (activeConversationId) {
    socket.emit("conversation:join", {
      conversationId: activeConversationId
    });
  }
});
```

A socket reconnect does not replace fetching message history. The database remains the source of truth.

## 8. Test with two users

- Open two browser profiles (or one normal and one private window).
- Register a different user in each.
- Create a direct conversation.
- Open the same conversation in both profiles.
- Send messages in both directions.
- In DevTools, inspect Network → WS and the browser Console.
- Turn off networking briefly, restore it, and verify the connection status returns to Live.
- Attempt a room join using an account that is not a participant; it should be rejected.

## 9. Common connection errors

| Symptom | Likely cause | Check |
|---|---|---|
| `io is not defined` | Socket.IO browser script did not load | CDN/network and script order |
| `Authentication required` | Token missing from localStorage | Login flow and `orbit_token` |
| `Invalid or expired session` | JWT expired or server secret changed | Login again; verify `JWT_SECRET` |
| CORS error | Frontend origin not allow-listed | Exact scheme, host and port in `CLIENT_ORIGIN` |
| Connection refused | Backend not running or wrong URL | API base and backend logs |
| Join rejected | User is not an active participant | `conversation_participants` row and `left_at` |
| Message acknowledged but not visible | Client room/listener state mismatch | `conversation:join`, active ID and `message:new` handler |

## 10. What the current client now does

- Connects once after the chat page loads.
- Sends the JWT in the handshake.
- Displays Live / Reconnecting / Offline status.
- Joins the selected conversation and rejoins after reconnect.
- Sends messages through Socket.IO when connected.
- Uses the REST send endpoint as an offline fallback.
- Receives `message:new` and de-duplicates by persisted message ID.
- Emits typing events and displays the other participant's typing state.
- Disconnects the socket on logout.

Do not expose your `.env` file or JWT secret in screenshots, source control or a university submission.
