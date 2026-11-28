'use strict';

function add(a, b) {
  return a + b;
}

function round2(value) {
  return Math.round(value * 100) / 100;
}

exports.add = add;
exports.round2 = round2;
