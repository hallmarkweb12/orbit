const jwt = require("jsonwebtoken");
const { pool } = require("../config/database");

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_MESSAGE_LENGTH = 5000;
const SEND_WINDOW_MS = 10_000;
const SEND_LIMIT = 20;
const onlineUsers = new Map();

function ackError(ack, code, message) {
  if (typeof ack === "function") ack({ ok: false, error: { code, message } });
}

async function isParticipant(conversationId, userId) {
  const result = await pool.query(
    `SELECT 1 FROM conversation_participants
     WHERE conversation_id = $1 AND user_id = $2 AND left_at IS NULL`,
    [conversationId, userId]
  );
  return result.rowCount > 0;
}

function attachSocketHandlers(io) {
  io.use((socket, next) => {
    try {
      const token = socket.handshake.auth && socket.handshake.auth.token;
      if (!token) return next(new Error("Authentication required"));
      const claims = jwt.verify(token, process.env.JWT_SECRET);
      if (!claims.id) return next(new Error("Invalid session"));
      socket.user = { id: claims.id, username: claims.username };
      next();
    } catch {
      next(new Error("Invalid or expired session"));
    }
  });

  io.on("connection", async (socket) => {
    const userId = socket.user.id;
    socket.join(`user:${userId}`);
    const sockets = onlineUsers.get(userId) || new Set();
    sockets.add(socket.id);
    onlineUsers.set(userId, sockets);
    if (sockets.size === 1) {
      io.emit("presence:update", { userId, status: "online" });
    }

    socket.data.sendTimestamps = [];

    socket.on("conversation:join", async (payload = {}, ack) => {
      try {
        const conversationId = payload.conversationId;
        if (typeof conversationId !== "string" || !UUID_RE.test(conversationId)) {
          return ackError(ack, "INVALID_CONVERSATION", "A valid conversation ID is required.");
        }
        if (!(await isParticipant(conversationId, userId))) {
          return ackError(ack, "FORBIDDEN", "You are not an active participant in this conversation.");
        }
        await socket.join(`conversation:${conversationId}`);
        if (typeof ack === "function") ack({ ok: true, conversationId });
      } catch {
        ackError(ack, "INTERNAL_ERROR", "Could not join the conversation.");
      }
    });

    socket.on("conversation:leave", async (payload = {}, ack) => {
      const conversationId = payload.conversationId;
      if (typeof conversationId === "string" && UUID_RE.test(conversationId)) {
        await socket.leave(`conversation:${conversationId}`);
      }
      if (typeof ack === "function") ack({ ok: true });
    });

    socket.on("message:send", async (payload = {}, ack) => {
      try {
        const now = Date.now();
        socket.data.sendTimestamps = socket.data.sendTimestamps.filter(t => now - t < SEND_WINDOW_MS);
        if (socket.data.sendTimestamps.length >= SEND_LIMIT) {
          return ackError(ack, "RATE_LIMITED", "You're sending messages too quickly. Try again shortly.");
        }
        const conversationId = payload.conversationId;
        const clientMessageId = payload.clientMessageId;
        const body = typeof payload.body === "string" ? payload.body.trim() : "";
        if (typeof conversationId !== "string" || !UUID_RE.test(conversationId)) {
          return ackError(ack, "INVALID_CONVERSATION", "A valid conversation ID is required.");
        }
        if (typeof clientMessageId !== "string" || !UUID_RE.test(clientMessageId)) {
          return ackError(ack, "INVALID_MESSAGE_ID", "A valid client message ID is required.");
        }
        if (!body || body.length > MAX_MESSAGE_LENGTH) {
          return ackError(ack, "INVALID_BODY", "Messages must contain 1–5000 characters.");
        }
        if (!(await isParticipant(conversationId, userId))) {
          return ackError(ack, "FORBIDDEN", "You cannot send messages to this conversation.");
        }
        socket.data.sendTimestamps.push(now);

        const result = await pool.query(
          `WITH inserted AS (
             INSERT INTO messages(conversation_id, sender_id, body, message_type, client_message_id)
             VALUES($1, $2, $3, 'text', $4)
             ON CONFLICT (conversation_id, sender_id, client_message_id) WHERE client_message_id IS NOT NULL DO NOTHING
             RETURNING id, conversation_id, sender_id, body, created_at
           )
           SELECT i.id, i.conversation_id, i.sender_id, i.body, i.created_at,
                  u.username, u.display_name
           FROM inserted i JOIN users u ON u.id = i.sender_id
           UNION ALL
           SELECT m.id, m.conversation_id, m.sender_id, m.body, m.created_at,
                  u.username, u.display_name
           FROM messages m JOIN users u ON u.id = m.sender_id
           WHERE m.conversation_id = $1 AND m.sender_id = $2 AND m.client_message_id = $4
             AND NOT EXISTS (SELECT 1 FROM inserted)
           LIMIT 1`,
          [conversationId, userId, body, clientMessageId]
        );
        const message = result.rows[0];
        if (!message) return ackError(ack, "PERSISTENCE_FAILED", "Message could not be saved.");
        await pool.query("UPDATE conversations SET updated_at = NOW() WHERE id = $1", [conversationId]);
        io.to(`conversation:${conversationId}`).emit("message:new", message);
        if (typeof ack === "function") ack({ ok: true, message });
      } catch (err) {
        if (err.code === "23503") return ackError(ack, "INVALID_CONVERSATION", "Conversation is no longer available.");
        console.error("Socket message:send failed:", err);
        ackError(ack, "INTERNAL_ERROR", "Message could not be sent. Please try again.");
      }
    });

    for (const event of ["typing:start", "typing:stop"]) {
      socket.on(event, async (payload = {}) => {
        const conversationId = payload.conversationId;
        if (typeof conversationId !== "string" || !UUID_RE.test(conversationId)) return;
        if (!socket.rooms.has(`conversation:${conversationId}`)) return;
        socket.to(`conversation:${conversationId}`).emit(event, {
          conversationId,
          userId,
          username: socket.user.username
        });
      });
    }

    socket.on("disconnect", async () => {
      const current = onlineUsers.get(userId);
      if (current) {
        current.delete(socket.id);
        if (current.size === 0) {
          onlineUsers.delete(userId);
          io.emit("presence:update", { userId, status: "offline" });
          pool.query("UPDATE users SET last_seen_at = NOW() WHERE id = $1", [userId]).catch(() => {});
        }
      }
    });
  });
}

module.exports = { attachSocketHandlers };
