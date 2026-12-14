const configService = require('./configService');
const dailyImageScheduler = require('./dailyImageScheduler');
const outageReasonService = require('./outageReasonService');
const plannedScheduleService = require('./plannedScheduleService');
const statusService = require('./statusService');
const telegramService = require('./telegramService');

module.exports = {
  ...configService,
  ...dailyImageScheduler,
  ...outageReasonService,
  ...plannedScheduleService,
  ...statusService,
  ...telegramService,
};

