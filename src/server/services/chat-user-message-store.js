"use strict";

const MAX_PERSONA_LENGTH = 32;
const MAX_CONTENT_LENGTH = 3000;
const MAX_IP_LENGTH = 255;

function validationError(message) {
  const error = new Error(message);
  error.statusCode = 400;
  return error;
}

function cleanRequiredString(value, label, maxLength) {
  const text = String(value || "").trim();
  if (!text) {
    throw validationError(`${label}不能为空`);
  }
  if (text.length > maxLength) {
    throw validationError(`${label}过长`);
  }
  return text;
}

function cleanIp(value) {
  return (String(value || "unknown").trim() || "unknown").slice(0, MAX_IP_LENGTH);
}

function normalizeChatUserMessage(input, { defaultOccurredAt = Date.now() } = {}) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw validationError("用户输入格式不正确");
  }

  const occurredAt = Number(input.occurredAt ?? defaultOccurredAt);
  if (!Number.isSafeInteger(occurredAt) || occurredAt < 1) {
    throw validationError("用户输入时间不正确");
  }

  return {
    occurredAt,
    ip: cleanIp(input.ip),
    persona: cleanRequiredString(input.persona, "聊天角色", MAX_PERSONA_LENGTH),
    content: cleanRequiredString(input.content, "用户输入", MAX_CONTENT_LENGTH),
  };
}

function createChatUserMessageStore({ pool, now = Date.now }) {
  if (!pool) {
    throw new Error("chat user message store requires a MySQL pool");
  }

  async function initialize() {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS chat_user_messages (
        id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
        occurred_at BIGINT UNSIGNED NOT NULL,
        ip VARCHAR(255) NOT NULL DEFAULT 'unknown',
        persona VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
        content TEXT NOT NULL,
        PRIMARY KEY (id),
        KEY chat_user_messages_occurred_at_idx (occurred_at),
        KEY chat_user_messages_persona_occurred_at_idx (persona, occurred_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    const [columns] = await pool.execute(
      `SELECT COLUMN_NAME AS columnName
      FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE()
        AND TABLE_NAME = 'chat_user_messages'
        AND COLUMN_NAME = 'ip'`,
    );
    if (columns.length === 0) {
      try {
        await pool.query(
          "ALTER TABLE chat_user_messages ADD COLUMN ip VARCHAR(255) NOT NULL DEFAULT 'unknown' AFTER occurred_at",
        );
      } catch (error) {
        // 多实例并发启动时，另一实例可能已经完成同一列迁移。
        if (error?.code !== "ER_DUP_FIELDNAME") {
          throw error;
        }
      }
    }
  }

  async function append(input) {
    const message = normalizeChatUserMessage(input, { defaultOccurredAt: now() });
    await pool.execute(
      `INSERT INTO chat_user_messages (
        occurred_at, ip, persona, content
      ) VALUES (?, ?, ?, ?)`,
      [message.occurredAt, message.ip, message.persona, message.content],
    );
  }

  return {
    append,
    initialize,
  };
}

module.exports = {
  createChatUserMessageStore,
  normalizeChatUserMessage,
};
