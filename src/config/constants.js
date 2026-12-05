const statuses = {
  offline: '❌Світло вимкнули',
  online: '✅Світло увімкнули',
};

const CHAT_ID = process.env.CHAT_ID;
const API_TOKEN = process.env.API_TOKEN;
const THREAD_ID = process.env.THREAD_ID;
const DAILY_THREAD_ID = process.env.DAILY_THREAD_ID;
const TG_BOT_URL = `https://api.telegram.org/bot${API_TOKEN}`;

const INTERNAL_CHECK_API_KEY = process.env.INTERNAL_CHECK_API_KEY;

const TIMEZONE = process.env.TIMEZONE || 'Europe/Kyiv';

// DTEK outage reason lookup via GitHub Actions (disabled when token/repo are missing)
const GITHUB_DISPATCH_TOKEN = process.env.GITHUB_DISPATCH_TOKEN;
const GITHUB_REPO = process.env.GITHUB_REPO;
// DTEK publishes reason with a delay, so scraper reruns until reason is found
const parsedReasonCheckIntervalMinutes = Number(
  process.env.OUTAGE_REASON_CHECK_INTERVAL_MINUTES,
);
const OUTAGE_REASON_CHECK_INTERVAL_MINUTES =
  Number.isFinite(parsedReasonCheckIntervalMinutes) &&
  parsedReasonCheckIntervalMinutes > 0
    ? parsedReasonCheckIntervalMinutes
    : 10;
const parsedReasonMaxWaitMinutes = Number(
  process.env.OUTAGE_REASON_MAX_WAIT_MINUTES,
);
const OUTAGE_REASON_MAX_WAIT_MINUTES =
  Number.isFinite(parsedReasonMaxWaitMinutes) && parsedReasonMaxWaitMinutes > 0
    ? parsedReasonMaxWaitMinutes
    : 60;

module.exports = {
  API_TOKEN,
  CHAT_ID,
  INTERNAL_CHECK_API_KEY,
  DAILY_THREAD_ID,
  GITHUB_DISPATCH_TOKEN,
  GITHUB_REPO,
  OUTAGE_REASON_CHECK_INTERVAL_MINUTES,
  OUTAGE_REASON_MAX_WAIT_MINUTES,
  statuses,
  TIMEZONE,
  TG_BOT_URL,
  THREAD_ID,
};
