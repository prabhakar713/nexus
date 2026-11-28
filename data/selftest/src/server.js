'use strict';
// Synthetic fixture for "nexus selftest". It is parsed and rewritten in a temporary copy only. It is never run.
const express = require('express');
const util = require('util');
const fs = require('fs');

const app = express();

app.get('/health', (req, res) => {
  res.json({ ok: true });
});

app.get('/accounts/:id', (req, res) => {
  const ids = [req.params.id];
  res.json({ list: util.isArray(ids) });
});

app.post('/accounts', (req, res) => {
  const body = req.body;
  res.json({ buffer: util.isBuffer(body) });
});

fs.access('/tmp/selftest', fs.F_OK, () => {});

module.exports = app;
