const fetch = require('node-fetch');
const FormData = require('form-data');

const {
  API_TOKEN,
  CHAT_ID: DEFAULT_CHAT_ID,
  THREAD_ID: DEFAULT_THREAD_ID,
  TG_BOT_URL,
} = require('../config/constants');

function buildThreadPayload(threadId) {
  if (!threadId) {
    return {};
  }

  return { message_thread_id: threadId };
}

/**
 * Build an error that keeps Telegram's status code and description
 * @param {object} response - node-fetch Response
 * @returns {Promise<Error>}
 */
async function buildApiError(response) {
  let details = '';
  try {
    details = await response.text();
  } catch {
    // body unavailable
  }
  const error = new Error(
    `Telegram API Error: ${response.status} ${response.statusText} ${details}`.trim(),
  );
  error.status = response.status;
  return error;
}

const SEND_MAX_ATTEMPTS = 3;
const SEND_RETRY_DELAY_MS = 1500;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Network errors (no status), 429 and 5xx are transient; other 4xx (e.g. bad HTML) are not
function isRetryable(error) {
  return !error.status || error.status === 429 || error.status >= 500;
}

/**
 * Send message to Telegram chat
 * @param {string} message - HTML formatted message
 * @param {object} logger - Fastify logger instance
 * @param {object} options - Optional parameters
 * @param {string} options.chatId - Chat ID override (defaults to env CHAT_ID)
 * @param {string} options.threadId - Thread ID override for this message
 * @returns {Promise<object|undefined>} Telegram API response
 */
async function sendMessage(message, logger, options = {}) {
  const { chatId = DEFAULT_CHAT_ID, threadId = DEFAULT_THREAD_ID } = options;
  const body = JSON.stringify({
    chat_id: chatId,
    text: message,
    parse_mode: 'HTML',
    ...buildThreadPayload(threadId),
  });

  for (let attempt = 1; attempt <= SEND_MAX_ATTEMPTS; attempt += 1) {
    try {
      const response = await fetch(`${TG_BOT_URL}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
      });

      if (!response.ok) {
        throw await buildApiError(response);
      }

      return await response.json();
    } catch (error) {
      const isLast = attempt === SEND_MAX_ATTEMPTS;
      if (isLast || !isRetryable(error)) {
        logger?.error({ err: error, attempt }, 'Error sending message');
        return undefined;
      }
      logger?.warn({ err: error, attempt }, 'Retrying sendMessage');
      await sleep(SEND_RETRY_DELAY_MS * attempt);
    }
  }
}

/**
 * Edit text of previously sent Telegram message
 * @param {number} messageId - Telegram message_id
 * @param {string} message - New HTML formatted text
 * @param {object} logger - Fastify logger instance
 * @param {object} options - Optional parameters
 * @param {string} options.chatId - Chat ID override (defaults to env CHAT_ID)
 * @returns {Promise<object|undefined>} Telegram API response
 */
async function editMessage(messageId, message, logger, options = {}) {
  const { chatId = DEFAULT_CHAT_ID } = options;
  try {
    const response = await fetch(`${TG_BOT_URL}/editMessageText`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        message_id: messageId,
        text: message,
        parse_mode: 'HTML',
      }),
    });

    if (!response.ok) {
      throw await buildApiError(response);
    }

    return await response.json();
  } catch (error) {
    logger?.error({ err: error }, 'Error editing message');
  }
}

/**
 * Send photo to Telegram chat
 * @param {string|object} photoInput - Public photo URL or binary payload
 * @param {string} caption - Optional photo caption
 * @param {object} logger - Fastify logger instance
 * @param {object} options - Optional parameters
 * @param {string} options.chatId - Chat ID override (defaults to env CHAT_ID)
 * @param {string} options.threadId - Thread ID override for this photo
 * @returns {Promise<object|undefined>} Telegram API response
 */
async function sendPhoto(photoInput, caption, logger, options = {}) {
  const { chatId = DEFAULT_CHAT_ID, threadId } = options;
  try {
    let response;
    if (
      photoInput &&
      typeof photoInput === 'object' &&
      photoInput.photoBuffer
    ) {
      const form = new FormData();
      form.append('chat_id', chatId);
      form.append('photo', photoInput.photoBuffer, {
        contentType: photoInput.contentType || 'image/png',
        filename: photoInput.fileName || 'schedule.png',
      });
      if (caption) {
        form.append('caption', caption);
        form.append('parse_mode', 'HTML');
      }
      const threadPayload = buildThreadPayload(threadId);
      if (threadPayload.message_thread_id) {
        form.append('message_thread_id', threadPayload.message_thread_id);
      }

      response = await fetch(`${TG_BOT_URL}/sendPhoto`, {
        method: 'POST',
        headers: form.getHeaders(),
        body: form,
      });
    } else {
      response = await fetch(`${TG_BOT_URL}/sendPhoto`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: chatId,
          photo: photoInput,
          caption,
          parse_mode: 'HTML',
          ...buildThreadPayload(threadId),
        }),
      });
    }

    if (!response.ok) {
      throw await buildApiError(response);
    }

    return await response.json();
  } catch (error) {
    logger?.error({ err: error }, 'Error sending photo');
  }
}

module.exports = {
  editMessage,
  sendMessage,
  sendPhoto,
};

