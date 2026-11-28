// SYNTHETIC FIXTURE. ES module that loads a CommonJS module through createRequire.
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
export const legacy = require('./legacy.js');
