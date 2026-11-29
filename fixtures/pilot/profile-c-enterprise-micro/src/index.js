const util = require('util');

function formatLedgerError(err) {
  if (err instanceof Error) return err.message;
  return String(err);
}

function normalizeBatch(entries) {
  return util.isArray(entries) ? entries : [entries];
}

module.exports = { formatLedgerError, normalizeBatch };
