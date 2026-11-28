const Koa = require('koa');
const Router = require('@koa/router');

const app = new Koa();
const router = new Router({ prefix: '/v1' });

router.get('/balances/:account', async (ctx) => { ctx.body = {}; });
router.post('/holds', async (ctx) => { ctx.body = {}; });
router.get('/health', async (ctx) => { ctx.body = 'ok'; });

app.use(router.routes());
app.use(async (ctx, next) => { await next(); });
app.listen(process.env.KOA_PORT || 4000);
