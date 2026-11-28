import Fastify from 'fastify';
import mysql from 'mysql2/promise';

const fastify = Fastify({ logger: false });
const db = await mysql.createPool({ uri: process.env.MYSQL_URL });

fastify.get('/healthz', async () => ({ ok: true }));
fastify.get('/payments/:id', async (request) => ({ id: request.params.id }));
fastify.post('/payments', { schema: {} }, async () => ({ created: true }));
fastify.route({
  method: 'DELETE',
  url: '/payments/:id',
  handler: async () => ({ deleted: true }),
});
fastify.route({
  method: ['GET', 'HEAD'],
  url: '/statements',
  handler: async () => ([]),
});
fastify.register(async (instance) => {
  instance.get('/ping', async () => 'pong');
}, { prefix: '/internal' });

await fastify.listen({ port: Number(process.env.PORT ?? 8080) });
