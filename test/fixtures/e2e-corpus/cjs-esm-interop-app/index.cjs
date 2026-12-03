const util = require('util');

async function loadHelper() {
  const mod = await import('./helper.mjs');
  return {
    isBuf: util.isBuffer(Buffer.from('ok')),
    greeting: mod.greet(),
  };
}

if (require.main === module) {
  loadHelper().then((res) => {
    if (!res.isBuf || res.greeting !== 'hello') process.exit(1);
    console.log('cjs-esm-interop-app passed');
  });
}

module.exports = { loadHelper };
