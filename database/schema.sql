BEGIN;

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    username VARCHAR(30) NOT NULL,
    email VARCHAR(255) NOT NULL,
    password_hash TEXT NOT NULL,
    display_name VARCHAR(100) NOT NULL,
    bio VARCHAR(250),
    avatar_url TEXT,
    last_seen_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX users_username_unique
    ON users (LOWER(username));

CREATE UNIQUE INDEX users_email_unique
    ON users (LOWER(email));

CREATE TABLE conversations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    type VARCHAR(10) NOT NULL
        CHECK (type IN ('direct', 'group')),
    title VARCHAR(100),
    created_by UUID REFERENCES users(id) ON DELETE SET NULL,
    -- For direct chats, generate server-side from the two sorted user UUIDs.
    -- Example: smaller-uuid:larger-uuid
    direct_key TEXT UNIQUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT conversations_type_fields_check CHECK (
        (type = 'direct' AND direct_key IS NOT NULL AND title IS NULL)
        OR
        (type = 'group' AND direct_key IS NULL AND title IS NOT NULL)
    )
);

CREATE TABLE conversation_participants (
    conversation_id UUID NOT NULL
        REFERENCES conversations(id) ON DELETE CASCADE,
    user_id UUID NOT NULL
        REFERENCES users(id) ON DELETE CASCADE,
    role VARCHAR(10) NOT NULL DEFAULT 'member'
        CHECK (role IN ('member', 'admin')),
    joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    left_at TIMESTAMPTZ,
    muted_until TIMESTAMPTZ,
    PRIMARY KEY (conversation_id, user_id)
);

CREATE TABLE messages (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    conversation_id UUID NOT NULL,
    sender_id UUID NOT NULL,
    body TEXT,
    message_type VARCHAR(20) NOT NULL DEFAULT 'text'
        CHECK (message_type IN ('text', 'image', 'document', 'audio', 'video')),
    reply_to_id UUID,
    client_message_id UUID,
    edited_at TIMESTAMPTZ,
    deleted_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    -- Supports composite foreign keys that ensure reply and sender belong
    -- to the same conversation.
    CONSTRAINT messages_id_conversation_unique
        UNIQUE (id, conversation_id),

    CONSTRAINT messages_sender_is_participant
        FOREIGN KEY (conversation_id, sender_id)
        REFERENCES conversation_participants(conversation_id, user_id),

    CONSTRAINT messages_reply_same_conversation
        FOREIGN KEY (reply_to_id, conversation_id)
        REFERENCES messages(id, conversation_id),

    CONSTRAINT messages_content_check CHECK (
        (body IS NOT NULL AND LENGTH(BTRIM(body)) > 0)
        OR message_type <> 'text'
    )
);

CREATE TABLE message_attachments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    message_id UUID NOT NULL
        REFERENCES messages(id) ON DELETE CASCADE,
    original_filename VARCHAR(255) NOT NULL,
    storage_url TEXT NOT NULL,
    mime_type VARCHAR(100) NOT NULL,
    file_size BIGINT NOT NULL CHECK (file_size > 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE message_receipts (
    message_id UUID NOT NULL,
    conversation_id UUID NOT NULL,
    user_id UUID NOT NULL,
    delivered_at TIMESTAMPTZ,
    read_at TIMESTAMPTZ,

    PRIMARY KEY (message_id, user_id),

    CONSTRAINT receipts_message_same_conversation
        FOREIGN KEY (message_id, conversation_id)
        REFERENCES messages(id, conversation_id) ON DELETE CASCADE,

    CONSTRAINT receipts_user_is_participant
        FOREIGN KEY (conversation_id, user_id)
        REFERENCES conversation_participants(conversation_id, user_id),

    CONSTRAINT receipts_read_requires_delivery
        CHECK (read_at IS NULL OR delivered_at IS NOT NULL)
);

CREATE TABLE user_blocks (
    blocker_id UUID NOT NULL
        REFERENCES users(id) ON DELETE CASCADE,
    blocked_id UUID NOT NULL
        REFERENCES users(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (blocker_id, blocked_id),
    CONSTRAINT users_cannot_block_themselves
        CHECK (blocker_id <> blocked_id)
);

-- Query-performance indexes
CREATE INDEX idx_participants_user
    ON conversation_participants (user_id, joined_at DESC);

CREATE INDEX idx_messages_conversation_created
    ON messages (conversation_id, created_at DESC, id DESC);

CREATE UNIQUE INDEX idx_messages_client_idempotency
    ON messages (conversation_id, sender_id, client_message_id)
    WHERE client_message_id IS NOT NULL;

CREATE INDEX idx_messages_sender
    ON messages (sender_id, created_at DESC);

CREATE INDEX idx_attachments_message
    ON message_attachments (message_id);

CREATE INDEX idx_receipts_user_unread
    ON message_receipts (user_id, message_id)
    WHERE read_at IS NULL;

CREATE INDEX idx_conversations_created_by
    ON conversations (created_by);

COMMIT;
