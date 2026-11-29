const util = require('util');

function isTokenList(val) {
  return util.isArray(val);
}

module.exports = { isTokenList };
