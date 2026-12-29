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

  it('should return base message when status record cannot be read', async () => {
    // Arrange
    vi.spyOn(OfflineStatus, 'findByPk').mockRejectedValue(
      new Error('Your account or project has exceeded the quota.'),
    );

    // Act
    const message = await processStatusChange('offline', 1729699200, logger);

    // Assert
    expect(message).toContain('<b>');
    expect(message).not.toContain('⏳');
    expect(logger.error).toHaveBeenCalledOnce();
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
