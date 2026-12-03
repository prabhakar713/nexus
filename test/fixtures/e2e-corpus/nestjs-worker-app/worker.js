const crypto = require('node:crypto');
const tls = require('node:tls');
const { Worker } = require('node:worker_threads');
const { spawn } = require('node:child_process');

function hashToken(input) {
  return crypto.createHash('sha256').update(input).digest('hex');
}

function getTlsInfo() {
  return tls.DEFAULT_MAX_VERSION;
}

module.exports = { hashToken, getTlsInfo, Worker, spawn };
