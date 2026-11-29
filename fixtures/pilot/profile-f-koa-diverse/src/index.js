const util = require('util');

function koaHealth(ctx) {
  const tags = util.isArray(ctx?.tags) ? ctx.tags : [];
  return { status: 200, tags };
}

module.exports = { koaHealth };
