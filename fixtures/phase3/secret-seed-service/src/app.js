const express = require('express');
const { Pool } = require('pg');
const axios = require('axios');

const SEED_API_KEY = 'FAKE_SECRET_DO_NOT_LEAK_9F3A7C1E';
// FAKE_SECRET_DO_NOT_LEAK_9F3A7C1E appears in a comment on purpose
const app = express();
const pool = new Pool({ connectionString: 'postgres://svc:FAKE_SECRET_DO_NOT_LEAK_9F3A7C1E@db.invalid:5432/app' });

app.get('/hook/FAKE_SECRET_DO_NOT_LEAK_9F3A7C1E', (req, res) => res.end());
app.get('/accounts/:id', (req, res) => res.end());

axios.get('https://api.invalid/rates?token=FAKE_SECRET_DO_NOT_LEAK_9F3A7C1E', {
  headers: { Authorization: 'Bearer FAKE_SECRET_DO_NOT_LEAK_9F3A7C1E' },
});

const token = process.env.SERVICE_TOKEN || 'FAKE_SECRET_DO_NOT_LEAK_9F3A7C1E';
module.exports = { SEED_API_KEY };
app.listen(8081);
