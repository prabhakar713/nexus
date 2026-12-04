const util = require('util');
function checkString(val) {
  return util.isString(val);
}
module.exports = { checkString };
