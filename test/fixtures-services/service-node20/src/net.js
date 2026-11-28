// SYNTHETIC FIXTURE. Not real code.
import net from 'node:net';
import tls from 'node:tls';
import http from 'node:http';

export function dial(host, port) {
  // No family option: connection attempt behaviour changed in Node 20 (KB-003, second-hand).
  return net.connect({ host, port });
}

export function legacyTls(ctx) {
  return tls.createSecurePair(ctx, true, false, false);
}

export function health(host) {
  return new Promise((resolve) => http.get({ host, path: '/health' }, (r) => resolve(r.statusCode)));
}
