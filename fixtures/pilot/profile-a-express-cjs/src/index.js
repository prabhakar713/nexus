const url = require('url');
const util = require('util');

function parseTarget(raw) {
  return url.parse(raw, true);
}

function normalizeItems(input) {
  return util.isArray(input) ? input : [input];
}

function makeHeaderToken(text) {
  return new Buffer(text, 'utf8').toString('base64');
}

module.exports = { parseTarget, normalizeItems, makeHeaderToken };
