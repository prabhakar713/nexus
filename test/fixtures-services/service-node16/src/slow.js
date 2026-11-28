'use strict';
// SYNTHETIC FIXTURE. Not real code.
const SlowBuffer = require('buffer').SlowBuffer;

function pad(size) {
  return new SlowBuffer(size);
}

module.exports = { pad };
