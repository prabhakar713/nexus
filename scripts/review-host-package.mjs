// Isolate the CommonJS review contract for VS Code's Node 18-era extension host.
import { writeFileSync } from 'node:fs';
writeFileSync(new URL('../dist/review-host/package.json', import.meta.url), '{"type":"commonjs","private":true}\n');
