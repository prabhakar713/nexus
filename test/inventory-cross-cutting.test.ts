import { registerInventory } from '../src/cli/register-inventory.js';
import { describeCrossCutting } from './phase3-cross-cutting.js';

// T41: the generic cross-cutting tests C-01..C-10 (SPEC phase 3, section 0.9) for `nexus inventory`.
describeCrossCutting({
  name: 'nexus inventory',
  command: ['inventory'],
  register: registerInventory,
  args: (dir) => [dir],
  out: { flag: '--out', kind: 'file' },
  okExits: [0, 1],
  // service.dirName is the folder name by contract (SPEC 1.3); the C-10 copy has another folder name, so only that value is normalised
  normalize: (stdout, dir) => stdout.split(dir).join('<dir>').replace(/"dirName": "[^"]*"/, '"dirName": "<name>"'),
  sourceFiles: ['src/inventory', 'src/commands/inventory.ts', 'src/cli/register-inventory.ts'],
});
