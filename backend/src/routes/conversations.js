
const router = require("express").Router();
const { pool } = require("../config/database");
const { requireAuth } = require("../middleware/auth");

router.use(requireAuth);

// GET ALL CONVERSATIONS
router.get("/", async (req, res, next) => {
  try {
    const result = await pool.query(`
      SELECT c.id,c.type,c.title,c.updated_at,
        COALESCE(json_agg(json_build_object(
          'id',u.id,
          'username',u.username,
          'displayName',u.display_name,
          'avatarUrl',u.avatar_url
        )) FILTER (WHERE u.id IS NOT NULL),'[]') AS participants,
        (
          SELECT json_build_object(
            'id',m.id,
            'body',m.body,
            'senderId',m.sender_id,
            'createdAt',m.created_at
          )
          FROM messages m
          WHERE m.conversation_id=c.id
            AND m.deleted_at IS NULL
          ORDER BY m.created_at DESC
          LIMIT 1
        ) AS last_message
      FROM conversations c
      JOIN conversation_participants mine
        ON mine.conversation_id=c.id
        AND mine.user_id=$1
        AND mine.left_at IS NULL
      LEFT JOIN conversation_participants cp
        ON cp.conversation_id=c.id
        AND cp.left_at IS NULL
      LEFT JOIN users u ON u.id=cp.user_id
      GROUP BY c.id
      ORDER BY COALESCE(
        (SELECT MAX(created_at) FROM messages
         WHERE conversation_id=c.id),
        c.updated_at
      ) DESC
    `, [req.user.id]);

    res.json({ conversations: result.rows });
  } catch (err) {
    next(err);
  }
});

// CREATE OR GET DIRECT CONVERSATION
router.post("/direct", async (req, res, next) => {
  const client = await pool.connect();

  try {
    const username = String(req.body?.username || "")
      .trim()
      .toLowerCase();

    if (!username) {
      return res.status(400).json({
        error: "Enter a username."
      });
    }

    const target = (
      await client.query(
        "SELECT id FROM users WHERE LOWER(username)=$1",
        [username]
      )
    ).rows[0];

    if (!target) {
      return res.status(404).json({
        error: "No account found with that username."
      });
    }

    if (target.id === req.user.id) {
      return res.status(400).json({
        error: "You cannot start a chat with yourself."
      });
    }

    const blocked = await client.query(
      `SELECT 1 FROM user_blocks
       WHERE (blocker_id=$1 AND blocked_id=$2)
          OR (blocker_id=$2 AND blocked_id=$1)`,
      [req.user.id, target.id]
    );

    if (blocked.rowCount) {
      return res.status(403).json({
        error: "This conversation is unavailable."
      });
    }

    const ids = [req.user.id, target.id].sort();
    const key = ids.join(":");

    await client.query("BEGIN");

    let conversation = (
      await client.query(
        "SELECT id FROM conversations WHERE direct_key=$1",
        [key]
      )
    ).rows[0];

    if (!conversation) {
      conversation = (
        await client.query(
          `INSERT INTO conversations(type,direct_key,created_by)
           VALUES('direct',$1,$2)
           RETURNING id`,
          [key, req.user.id]
        )
      ).rows[0];

      await client.query(
        `INSERT INTO conversation_participants(conversation_id,user_id)
         VALUES($1,$2),($1,$3)
         ON CONFLICT DO NOTHING`,
        [conversation.id, ids[0], ids[1]]
      );
    }

    await client.query("COMMIT");

    res.status(201).json({
      conversationId: conversation.id
    });

  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    next(err);
  } finally {
    client.release();
  }
});

// GET MESSAGE HISTORY
router.get("/:id/messages", async (req, res, next) => {
  try {
    const member = await pool.query(
      `SELECT 1 FROM conversation_participants
       WHERE conversation_id=$1
         AND user_id=$2
         AND left_at IS NULL`,
      [req.params.id, req.user.id]
    );

    if (!member.rowCount) {
      return res.status(403).json({
        error: "You are not a member of this conversation."
      });
    }

    const before = req.query.before || null;

    const result = await pool.query(`
      SELECT
        m.id,
        m.conversation_id,
        m.body,
        m.message_type,
        m.sender_id,
        m.reply_to_id,
        m.edited_at,
        m.created_at,
        u.username,
        u.display_name
      FROM messages m
      JOIN users u ON u.id = m.sender_id
      WHERE m.conversation_id = $1
        AND m.deleted_at IS NULL
        AND ($2::timestamptz IS NULL OR m.created_at < $2)
      ORDER BY m.created_at DESC
      LIMIT 50
    `, [req.params.id, before]);

    res.json({
      messages: result.rows.reverse()
    });

  } catch (err) {
    next(err);
  }
});

// SEND MESSAGE (REST FALLBACK)
router.post("/:id/messages", async (req, res, next) => {
  const body = String(req.body?.body || "").trim();

  if (!body || body.length > 5000) {
    return res.status(400).json({
      error: "Messages must contain 1–5000 characters."
    });
  }

  try {
    const member = await pool.query(
      `SELECT 1 FROM conversation_participants
       WHERE conversation_id=$1
         AND user_id=$2
         AND left_at IS NULL`,
      [req.params.id, req.user.id]
    );

    if (!member.rowCount) {
      return res.status(403).json({
        error: "You are not a member of this conversation."
      });
    }

    const result = await pool.query(`
      WITH sent AS (
        INSERT INTO messages(
          conversation_id,
          sender_id,
          body,
          message_type
        )
        VALUES($1,$2,$3,'text')
        RETURNING *
      )
      SELECT
        sent.id,
        sent.conversation_id,
        sent.sender_id,
        sent.body,
        sent.created_at,
        u.username,
        u.display_name
      FROM sent
      JOIN users u ON u.id=sent.sender_id
    `, [req.params.id, req.user.id, body]);

    await pool.query(
      "UPDATE conversations SET updated_at=NOW() WHERE id=$1",
      [req.params.id]
    );

    const msg = result.rows[0];

    req.app.get("io")
      .to(`conversation:${req.params.id}`)
      .emit("message:new", msg);

    res.status(201).json({
      message: msg
    });

  } catch (err) {
    next(err);
  }
});

module.exports = router;
