'use strict';
// SYNTHETIC FIXTURE. Not real code.
const util = require('util');
const url = require('url');
const { isArray } = require('util');

function describe(req, defaults) {
  const parsed = url.parse(req.url);
  const merged = util._extend(defaults, parsed);
  const multi = util.isArray(merged.query) || isArray(merged.path);
  const flag = util.isBoolean(merged.flag);
  return { merged, multi, flag };
}

module.exports = { describe };
