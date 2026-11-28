'use strict';
const express = require('express');
const { Pool } = require('pg');
const Redis = require('ioredis');
const axios = require('axios');
const accounts = require('./routes/accounts');

const app = express();
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const cache = new Redis(process.env.REDIS_URL);
const port = process.env.PORT || 3000;

app.use(express.json());
app.use('/accounts', accounts);

app.get('/health', (req, res) => res.json({ status: 'up' }));
app.get('/ready', async (req, res) => {
  await pool.query('select 1');
  res.json({ status: 'ready' });
});
app.post('/transfers', async (req, res) => {
  const rate = await axios.get(process.env.FX_SERVICE_URL + '/rate');
  res.status(202).json({ rate: rate.data });
});
app.route('/limits')
  .get((req, res) => res.json({}))
  .put((req, res) => res.json({}));

app.listen(port);
