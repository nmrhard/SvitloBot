const fetch = require('node-fetch');

const { getActiveConfig } = require('./configService');
const { formatTime } = require('../utils/timeFormatter');

// Webhook must not wait long for schedule JSON
const FETCH_TIMEOUT_MS = 2000;
// Flapping power must not cause a fetch per event
const CACHE_TTL_MS = 5 * 60 * 1000;

// Last successfully loaded schedule: { url, json, loadedAt }
let scheduleCache = null;

function clearScheduleCache() {
  scheduleCache = null;
}

// Fresh cache, or fetch; on failure serve stale cache of the same URL
async function loadScheduleJson(url, fetchClient, logger) {
  const cached = scheduleCache?.url === url ? scheduleCache : null;
  if (cached && Date.now() - cached.loadedAt < CACHE_TTL_MS) return cached.json;

  try {
    const response = await fetchClient(url, { timeout: FETCH_TIMEOUT_MS });
    if (!response.ok) {
      throw new Error(`JSON fetch failed with status ${response.status}`);
    }
    const json = await response.json();
    scheduleCache = { json, loadedAt: Date.now(), url };
    return json;
  } catch (error) {
    if (!cached) throw error;
    logger?.warn({ err: error }, 'Schedule refresh failed, using cached schedule');
    return cached.json;
  }
}
// DTEK often cuts power earlier than scheduled (restore has no limit)
const PLANNED_TOLERANCE_SECONDS = 60 * 60;
// Only definite outages; "maybe" values are not planned
const OFF_HALVES = {
  first: [true, false],
  no: [true, true],
  second: [false, true],
};

function getZoneOffsetSeconds(epochSeconds, timeZone) {
  const parts = new Intl.DateTimeFormat('en-US', {
    day: '2-digit',
    hour: '2-digit',
    hourCycle: 'h23',
    minute: '2-digit',
    month: '2-digit',
    second: '2-digit',
    timeZone,
    year: 'numeric',
  })
    .formatToParts(new Date(epochSeconds * 1000))
    .reduce((acc, { type, value }) => ({ ...acc, [type]: Number(value) }), {});

  const asUtc = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
  );
  return asUtc / 1000 - epochSeconds;
}

// Wall-clock time in zone -> UNIX seconds (correct on DST days)
function zonedTimeToEpoch(dayEpoch, minutesFromMidnight, timeZone) {
  const dayStart = new Date(
    (dayEpoch + getZoneOffsetSeconds(dayEpoch, timeZone)) * 1000,
  );
  const wallClockAsUtc =
    Date.UTC(
      dayStart.getUTCFullYear(),
      dayStart.getUTCMonth(),
      dayStart.getUTCDate(),
    ) /
      1000 +
    minutesFromMidnight * 60;

  let epoch = wallClockAsUtc - getZoneOffsetSeconds(wallClockAsUtc, timeZone);
  epoch = wallClockAsUtc - getZoneOffsetSeconds(epoch, timeZone);
  return epoch;
}

/**
 * Convert schedule JSON to consecutive 30-minute slots
 * @param {object} scheduleJson - Baskerville42/outage-data-ua region JSON
 * @param {string} groupKey - Group key, e.g. GPV5.1
 * @param {string} timeZone - IANA timezone
 * @returns {Array<{start: number, end: number, off: boolean}>} Slots sorted by time
 */
function buildSlots(scheduleJson, groupKey, timeZone) {
  const factData = scheduleJson?.fact?.data;
  if (!factData || typeof factData !== 'object') return [];

  const dayEpochs = Object.keys(factData)
    .map(Number)
    .filter(Number.isFinite)
    .sort((a, b) => a - b);

  const slots = [];
  for (const dayEpoch of dayEpochs) {
    const groupData = factData[String(dayEpoch)]?.[groupKey];
    if (!groupData || typeof groupData !== 'object') break;

    for (let hour = 1; hour <= 24; hour += 1) {
      const value = groupData[String(hour)];
      // Unknown hour: data after it can't be trusted
      if (!value) return slots;

      const halves = OFF_HALVES[value] || [false, false];
      halves.forEach((off, half) => {
        const minutes = (hour - 1) * 60 + half * 30;
        slots.push({
          end: zonedTimeToEpoch(dayEpoch, minutes + 30, timeZone),
          off,
          start: zonedTimeToEpoch(dayEpoch, minutes, timeZone),
        });
      });
    }
  }

  // Days must follow each other without gaps
  const firstGap = slots.findIndex(
    (slot, index) => index > 0 && slot.start !== slots[index - 1].end,
  );
  return firstGap === -1 ? slots : slots.slice(0, firstGap);
}

function findSlotIndex(slots, time) {
  return slots.findIndex((slot) => slot.start <= time && time < slot.end);
}

/**
 * Planned time when light comes back for outage that started at eventTime
 * @param {Array} slots - Result of buildSlots
 * @param {number} eventTime - UNIX seconds
 * @returns {number|null} UNIX seconds or null if outage is not planned / end unknown
 */
function findPlannedOnTime(slots, eventTime) {
  let index = findSlotIndex(slots, eventTime);
  if (index === -1) return null;

  // Early cut: planned outage starts within tolerance (short outages included)
  while (!slots[index].off) {
    index += 1;
    if (
      index >= slots.length ||
      slots[index].start > eventTime + PLANNED_TOLERANCE_SECONDS
    ) {
      return null;
    }
  }

  while (index < slots.length && slots[index].off) index += 1;
  return index < slots.length ? slots[index].start : null;
}

/**
 * Next planned outage start after light came back at eventTime
 * @param {Array} slots - Result of buildSlots
 * @param {number} eventTime - UNIX seconds
 * @returns {number|null} UNIX seconds or null if no planned outage in data
 */
function findPlannedOffTime(slots, eventTime) {
  let index = findSlotIndex(slots, eventTime);
  if (index === -1) return null;

  // Restored inside planned outage (maybe much earlier): skip to its end
  while (index < slots.length && slots[index].off) index += 1;
  if (index >= slots.length) return null;

  for (let next = index + 1; next < slots.length; next += 1) {
    if (slots[next].off && !slots[next - 1].off) return slots[next].start;
  }
  return null;
}

/**
 * Build "planned on/off" line from already loaded schedule
 * @param {string} status - 'offline' or 'online'
 * @param {number} eventTime - UNIX seconds
 * @param {object} scheduleJson - Schedule JSON
 * @param {object} options - { groupKey, timeZone }
 * @returns {string} HTML line or empty string when schedule has no info
 */
function buildPlannedTimeText(
  status,
  eventTime,
  scheduleJson,
  { groupKey, timeZone },
) {
  const slots = buildSlots(scheduleJson, groupKey, timeZone);

  if (status === 'offline') {
    const plannedOn = findPlannedOnTime(slots, eventTime);
    return plannedOn
      ? `🗓 Планове включення: <b>${formatTime(plannedOn)}</b>`
      : '';
  }

  if (status === 'online') {
    const plannedOff = findPlannedOffTime(slots, eventTime);
    return plannedOff
      ? `🗓 Планове відключення: <b>${formatTime(plannedOff)}</b>`
      : '';
  }

  return '';
}

/**
 * Load schedule and build "planned on/off" line; never throws
 * @param {string} status - 'offline' or 'online'
 * @param {number} eventTime - UNIX seconds
 * @param {object} logger - Fastify logger instance
 * @param {object} options - Optional parameters
 * @param {Function} options.fetchClient - fetch implementation
 * @returns {Promise<string>} HTML line or empty string
 */
async function getPlannedTimeText(
  status,
  eventTime,
  logger,
  { fetchClient = fetch } = {},
) {
  try {
    const { dailyGroupKey, dailyJsonUrl, timezone } = await getActiveConfig();
    const scheduleJson = await loadScheduleJson(dailyJsonUrl, fetchClient, logger);
    return buildPlannedTimeText(status, eventTime, scheduleJson, {
      groupKey: dailyGroupKey,
      timeZone: timezone,
    });
  } catch (error) {
    logger?.warn({ err: error }, 'Planned schedule time unavailable');
    return '';
  }
}

module.exports = {
  buildPlannedTimeText,
  clearScheduleCache,
  buildSlots,
  findPlannedOffTime,
  findPlannedOnTime,
  getPlannedTimeText,
};
