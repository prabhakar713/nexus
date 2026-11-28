const cron = require('node-cron');

cron.schedule('0 2 * * *', () => {
  // nightly reconciliation
});

cron.schedule('*/5 * * * *', () => {});

setInterval(() => {}, 60000);
