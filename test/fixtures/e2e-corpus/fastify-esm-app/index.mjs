import pkg from './package.json' assert { type: 'json' };

export function startService(fastify) {
  fastify.addHook('onRequest', async (req) => {
    return req.connection.remoteAddress;
  });
  return fastify.listen(3000, '127.0.0.1');
}

export const serviceName = pkg.name;
