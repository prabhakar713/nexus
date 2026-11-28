const Hapi = require('@hapi/hapi');

async function start() {
  const server = Hapi.server({ port: 5000 });
  server.route({ method: 'GET', path: '/cards/{id}', handler: () => 'ok' });
  server.route([
    { method: 'POST', path: '/cards', handler: () => 'ok' },
    { method: ['PUT', 'PATCH'], path: '/cards/{id}', handler: () => 'ok' },
  ]);
  server.route({ method: 'GET', path: '/readiness', handler: () => 'ok' });
  await server.start();
}
start();
