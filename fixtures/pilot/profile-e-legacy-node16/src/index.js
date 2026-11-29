const fs = require('fs');
const util = require('util');

function cleanupCache(dirPath) {
  if (fs.existsSync(dirPath)) {
    fs.rmdirSync(dirPath, { recursive: true });
  }
}

function isLegacyError(e) {
  return util.isError(e);
}

module.exports = { cleanupCache, isLegacyError };
