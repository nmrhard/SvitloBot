import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  buildPlannedTimeText,
  buildSlots,
  clearScheduleCache,
  getPlannedTimeText,
} from '../../services/plannedScheduleService';

const GROUP = 'GPV5.1';
const OPTIONS = { groupKey: GROUP, timeZone: 'Europe/Kyiv' };
// 09.11.2026 00:00 Europe/Kyiv (UTC+2)
const DAY = 1794175200;
const NEXT_DAY = DAY + 24 * 3600;

function at(hours, minutes = 0, day = DAY) {
  return day + hours * 3600 + minutes * 60;
}

function buildDay(overrides = {}) {
  const day = {};
  for (let hour = 1; hour <= 24; hour += 1) day[String(hour)] = 'yes';
  return { ...day, ...overrides };
}

function buildSchedule(days) {
  return {
    fact: {
      data: Object.fromEntries(
        Object.entries(days).map(([epoch, groupData]) => [epoch, { [GROUP]: groupData }]),
      ),
      today: Number(Object.keys(days)[0]),
    },
  };
}

// Off 05:30-13:00 and 16:00-22:00, same as real DTEK data on this date
const TODAY = buildDay({
  6: 'second', 7: 'no', 8: 'no', 9: 'no', 10: 'no', 11: 'no', 12: 'no', 13: 'no',
  17: 'no', 18: 'no', 19: 'no', 20: 'no', 21: 'no', 22: 'no',
});
const SCHEDULE = buildSchedule({ [DAY]: TODAY });

describe('plannedScheduleService', () => {
  it('should split day into 48 half-hour slots', () => {
    const slots = buildSlots(SCHEDULE, GROUP, 'Europe/Kyiv');

    expect(slots).toHaveLength(48);
    expect(slots[10]).toEqual({ start: at(5), end: at(5, 30), off: false });
    expect(slots[11]).toEqual({ start: at(5, 30), end: at(6), off: true });
  });

  describe('offline', () => {
    it('should add planned light-on time for scheduled outage', () => {
      expect(buildPlannedTimeText('offline', at(5, 35), SCHEDULE, OPTIONS)).toBe(
        '🗓 Планове включення: <b>09.11.2026, 13:00</b>',
      );
    });

    it('should treat outage later than schedule as planned', () => {
      expect(buildPlannedTimeText('offline', at(16, 10), SCHEDULE, OPTIONS)).toBe(
        '🗓 Планове включення: <b>09.11.2026, 22:00</b>',
      );
    });

    it('should treat outage up to 60 minutes before schedule as planned', () => {
      expect(buildPlannedTimeText('offline', at(15, 40), SCHEDULE, OPTIONS)).toBe(
        '🗓 Планове включення: <b>09.11.2026, 22:00</b>',
      );
      expect(buildPlannedTimeText('offline', at(15), SCHEDULE, OPTIONS)).toBe(
        '🗓 Планове включення: <b>09.11.2026, 22:00</b>',
      );
    });

    it('should find short planned outage inside early window', () => {
      const schedule = buildSchedule({ [DAY]: buildDay({ 16: 'second' }) });

      // Off 15:30-16:00 only, light lost at 15:10
      expect(buildPlannedTimeText('offline', at(15, 10), schedule, OPTIONS)).toBe(
        '🗓 Планове включення: <b>09.11.2026, 16:00</b>',
      );
    });

    it('should add nothing when outage is not in schedule', () => {
      // More than 60 minutes before 16:00 outage
      expect(buildPlannedTimeText('offline', at(14, 50), SCHEDULE, OPTIONS)).toBe('');
      // Light should be on until next day
      expect(buildPlannedTimeText('offline', at(22, 30), SCHEDULE, OPTIONS)).toBe('');
    });

    it('should continue to next day schedule', () => {
      const schedule = buildSchedule({
        [DAY]: buildDay({ 24: 'no' }),
        [NEXT_DAY]: buildDay({ 1: 'no', 2: 'first' }),
      });

      expect(buildPlannedTimeText('offline', at(23, 10), schedule, OPTIONS)).toBe(
        '🗓 Планове включення: <b>10.11.2026, 01:30</b>',
      );
    });

    it('should add nothing when outage end is beyond known schedule', () => {
      const schedule = buildSchedule({ [DAY]: buildDay({ 24: 'no' }) });

      expect(buildPlannedTimeText('offline', at(23, 10), schedule, OPTIONS)).toBe('');
    });

    it('should ignore possible outages', () => {
      const schedule = buildSchedule({ [DAY]: buildDay({ 10: 'maybe', 11: 'mfirst' }) });

      expect(buildPlannedTimeText('offline', at(9, 10), schedule, OPTIONS)).toBe('');
    });

    it('should use wall-clock hours on DST change day', () => {
      // 25.10.2026: clocks go back, day lasts 25 hours
      const dstDay = 1792875600;
      const schedule = buildSchedule({ [dstDay]: buildDay({ 13: 'no' }) });

      // 12:10 Kyiv time (UTC+2 after change)
      expect(buildPlannedTimeText('offline', 1792923000, schedule, OPTIONS)).toBe(
        '🗓 Планове включення: <b>25.10.2026, 13:00</b>',
      );
    });
  });

  describe('online', () => {
    it('should add next planned outage time', () => {
      expect(buildPlannedTimeText('online', at(14), SCHEDULE, OPTIONS)).toBe(
        '🗓 Планове відключення: <b>09.11.2026, 16:00</b>',
      );
    });

    it('should treat restore later than schedule as planned', () => {
      expect(buildPlannedTimeText('online', at(13, 20), SCHEDULE, OPTIONS)).toBe(
        '🗓 Планове відключення: <b>09.11.2026, 16:00</b>',
      );
    });

    it('should add next outage when light is back much earlier than schedule', () => {
      // Planned outage lasts until 13:00
      expect(buildPlannedTimeText('online', at(12, 40), SCHEDULE, OPTIONS)).toBe(
        '🗓 Планове відключення: <b>09.11.2026, 16:00</b>',
      );
      expect(buildPlannedTimeText('online', at(11, 50), SCHEDULE, OPTIONS)).toBe(
        '🗓 Планове відключення: <b>09.11.2026, 16:00</b>',
      );
    });

    it('should add nothing when no more outages in schedule', () => {
      expect(buildPlannedTimeText('online', at(22, 5), SCHEDULE, OPTIONS)).toBe('');
    });
  });

  it('should add nothing when schedule has no data for event date', () => {
    expect(buildPlannedTimeText('offline', at(6, 0, NEXT_DAY), SCHEDULE, OPTIONS)).toBe('');
  });

  describe('getPlannedTimeText', () => {
    beforeEach(() => {
      clearScheduleCache();
      vi.useRealTimers();
    });

    it('should load schedule and build line', async () => {
      const fetchClient = vi.fn(async () => ({ ok: true, json: async () => SCHEDULE }));

      const text = await getPlannedTimeText('online', at(12, 55), undefined, { fetchClient });

      expect(text).toBe('🗓 Планове відключення: <b>09.11.2026, 16:00</b>');
    });

    it('should add nothing when schedule is unavailable', async () => {
      const fetchClient = vi.fn(async () => {
        throw new Error('network timeout');
      });

      expect(await getPlannedTimeText('offline', at(6), undefined, { fetchClient })).toBe('');
    });

    it('should fetch schedule once for events within cache TTL', async () => {
      const fetchClient = vi.fn(async () => ({ ok: true, json: async () => SCHEDULE }));

      await getPlannedTimeText('online', at(12, 55), undefined, { fetchClient });
      await getPlannedTimeText('offline', at(16, 5), undefined, { fetchClient });

      expect(fetchClient).toHaveBeenCalledTimes(1);
    });

    it('should serve stale schedule when refresh fails', async () => {
      vi.useFakeTimers();
      const fetchClient = vi
        .fn()
        .mockResolvedValueOnce({ ok: true, json: async () => SCHEDULE })
        .mockRejectedValue(new Error('network timeout'));
      const logger = { warn: vi.fn() };

      await getPlannedTimeText('online', at(12, 55), logger, { fetchClient });
      vi.advanceTimersByTime(6 * 60 * 1000);
      const text = await getPlannedTimeText('online', at(12, 55), logger, { fetchClient });

      expect(fetchClient).toHaveBeenCalledTimes(2);
      expect(text).toBe('🗓 Планове відключення: <b>09.11.2026, 16:00</b>');
      expect(logger.warn).toHaveBeenCalledWith(
        { err: expect.any(Error) },
        'Schedule refresh failed, using cached schedule',
      );
    });

    it('should log cause when schedule is unavailable and not cached', async () => {
      const fetchClient = vi.fn(async () => {
        throw new Error('network timeout');
      });
      const logger = { warn: vi.fn() };

      await getPlannedTimeText('offline', at(6), logger, { fetchClient });

      expect(logger.warn).toHaveBeenCalledWith(
        { err: expect.any(Error) },
        'Planned schedule time unavailable',
      );
    });
  });
});
