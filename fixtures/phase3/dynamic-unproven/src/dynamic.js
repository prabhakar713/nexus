const express = require('express');
const app = express();
const methods = ['get', 'post'];
const base = process.env.API_BASE;

app.get(base + '/status', (req, res) => res.end());
methods.forEach((m) => app[m]('/dyn', (req, res) => res.end()));
const mod = process.argv[2];
require(mod);
app.get(buildPath(), (req, res) => res.end());
const name = process.argv[3];
console.log(process.env[name]);
