'use strict';
// SYNTHETIC FIXTURE. Fire-and-forget promise with no handler.
// Behaviour of unhandled rejections changed at Node 15 (KB-021). No NEXUS rule covers this.
function refresh() {
  return Promise.reject(new Error('synthetic failure'));
}

function start() {
  refresh();
}

module.exports = { start };
