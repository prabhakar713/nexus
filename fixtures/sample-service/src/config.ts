import limits from './limits.json' assert { type: 'json' };
import { isArray } from 'node:util';

export const max = isArray(limits) ? limits.length : 0;
