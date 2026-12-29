import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const { OfflineStatus } = require('../../models');
const { processStatusChange } = require('../../services/statusService');

const logger = { error: vi.fn(), info: vi.fn(), warn: vi.fn() };

describe('processStatusChange when DB is unavailable', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    logger.error.mockClear();
  });

  it('should return base message when DB is fully unavailable', async () => {
    // Arrange
    const quotaError = new Error('Your account or project has exceeded the quota.');
    vi.spyOn(OfflineStatus, 'findByPk').mockRejectedValue(quotaError);
    vi.spyOn(OfflineStatus, 'upsert').mockRejectedValue(quotaError);

    // Act
    const message = await processStatusChange('offline', 1729699200, logger);

    // Assert
    expect(message).toContain('<b>');
    expect(message).not.toContain('⏳');
    expect(logger.error).toHaveBeenCalledTimes(2);
  });

  it('should still persist new status when read fails', async () => {
    // Arrange
    vi.spyOn(OfflineStatus, 'findByPk').mockRejectedValue(new Error('read failed'));
    const upsert = vi.spyOn(OfflineStatus, 'upsert').mockResolvedValue([{}, true]);

    // Act
    const message = await processStatusChange('online', 1729699200, logger);

    // Assert
    expect(message).toContain('<b>');
    expect(upsert).toHaveBeenCalledWith({
      id: 1,
      offlineStart: null,
      onlineStart: 1729699200,
    });
  });

  it('should return message when status record cannot be updated', async () => {
    // Arrange
    const record = {
      offlineStart: 1729690000,
      onlineStart: null,
      update: vi.fn().mockRejectedValue(new Error('quota exceeded')),
    };
    vi.spyOn(OfflineStatus, 'findByPk').mockResolvedValue(record);

    // Act
    const message = await processStatusChange('online', 1729699200, logger);

    // Assert
    expect(message).toContain('⏳');
    expect(logger.error).toHaveBeenCalledOnce();
  });
});
