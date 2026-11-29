const { isTokenList } = require('../../../packages/shared-auth/index.js');

function validateScopes(scopes) {
  return isTokenList(scopes) && scopes.length > 0;
}

module.exports = { validateScopes };
