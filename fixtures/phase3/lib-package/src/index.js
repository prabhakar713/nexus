'use strict';
const { add, round2 } = require('./math');

function formatAmount(amount, currency) {
  return `${currency} ${round2(amount)}`;
}

async function fetchRate(currency, date, opts) {
  return 1;
}

const internalHelper = () => 0;

module.exports = { formatAmount, fetchRate, add };
module.exports.VERSION = '2.1.0';
