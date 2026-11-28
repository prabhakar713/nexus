import { defineRecipe, type Recipe } from '../core/recipe.js';
import { analyseUtilIsTypes } from './t34-util-is-types.js';
import { analyseDirentPath } from './t34-dirent-path.js';
import { analyseBufferCtorLiteral } from './t34-buffer-ctor-literal.js';
import { analyseFsTruncateFd } from './t34-fs-truncate-fd.js';
import { analyseDnsLookupNumericFamily } from './t34-dns-lookup-numeric-family.js';
import { analyseCreateRequireFromPath } from './t34-create-require-from-path.js';

/** T34: six SAFE code recipes from the capability catalogue (research/capability-design/recipes/catalogue.md). Registered by the integrator in src/recipes/index.ts. */
export const T34_RECIPES: Recipe[] = [
  defineRecipe({
    id: 'nexus.util-is-types',
    description: 'util.isDate(x) and util.isRegExp(x) become util.types.isDate(x) and util.types.isRegExp(x) (DEP0047, DEP0055, removed in Node 23; util.types exists since Node 10). Only a call with exactly one argument on a binding of the whole util module (default import, namespace import, require). A named import, a destructured require, a direct require(\'util\').isDate call, util[\'isDate\'], an assignment and a use that is not a call (typeof util.isDate, arr.filter(util.isDate)) are REVIEW: reported and NOT rewritten. x instanceof Date is not the replacement and is never written.',
    appliesTo: 23,
    risk: 'low',
    bankingSensitive: false,
    outputFloor: '10.0.0',
    affects: [14, 16, 18, 20, 22],
  }, analyseUtilIsTypes),
  defineRecipe({
    id: 'nexus.dirent-path',
    description: 'dirent.path becomes dirent.parentPath (DEP0178: path was removed in Node 24 and reads as undefined, so paths silently go wrong) only when the receiver is proven a Dirent: the loop variable of for-of, or the first parameter of a forEach/map/find/... callback, over fs.readdirSync or fs.promises.readdir called with an object literal { withFileTypes: true }, directly or through a const. Needs Node 18.20 or later (output floor) and, in TypeScript files, @types/node 20 or later. Not rewritten: req.path and any other .path, readdir without withFileTypes, fs-extra, a function parameter, a class field. An assignment, destructuring { path }, a filter/sort/slice chain and a reassigned receiver are REVIEW and left unchanged.',
    appliesTo: 24,
    risk: 'medium',
    bankingSensitive: false,
    outputFloor: '18.20.0',
    affects: [18, 20, 22],
  }, analyseDirentPath),
  defineRecipe({
    id: 'nexus.buffer-ctor-literal',
    description: "new Buffer('lit') and Buffer([..]) become Buffer.from(..), and new Buffer(16) becomes Buffer.alloc(16) (DEP0005), only for a string, template or array literal, or a plain non-negative integer literal. An argument of unknown type (a number cannot be told from a string), a fractional, negative or huge number, a non-literal encoding, a spread, and every call in a file that declares its own Buffer or takes it from another module (safe-buffer) are REVIEW: reported and NOT rewritten. Buffer.from and Buffer.alloc are not touched.",
    appliesTo: 10,
    risk: 'low',
    bankingSensitive: false,
    affects: [14, 16, 18, 20, 22],
  }, analyseBufferCtorLiteral),
  defineRecipe({
    id: 'nexus.fs-truncate-fd',
    description: 'fs.truncate(fd, ..) and fs.truncateSync(fd, ..) become fs.ftruncate and fs.ftruncateSync (DEP0081, End-of-Life in Node 24: throws ERR_INVALID_ARG_TYPE) only when the first argument is proven a file descriptor (an integer literal, a const bound to fs.openSync, or the never-assigned second parameter of the last-argument callback of fs.open) and fs is a namespace binding of node:fs. A path argument (the normal case), a let/var descriptor, a reassigned callback parameter, a named import, a destructured require and fs/promises are never rewritten; the ones that look like a descriptor are REVIEW.',
    appliesTo: 24,
    risk: 'low',
    bankingSensitive: false,
    affects: [14, 16, 18, 20, 22],
  }, analyseFsTruncateFd),
  defineRecipe({
    id: 'nexus.dns-lookup-numeric-family',
    description: "dns.lookup(host, { family: '4' }) becomes { family: 4 } and '6' becomes 6 (DEP0153, End-of-Life in Node 18: a digit string throws ERR_INVALID_ARG_VALUE). Only a string literal \"4\" or \"6\" in an object literal passed as the second argument of lookup from node:dns or node:dns/promises. 'IPv4' and 'IPv6' (valid on every version), a numeric family, a family that is not a literal (config values stay detect-only), other digit strings (REVIEW) and net.connect are not rewritten.",
    appliesTo: 18,
    risk: 'low',
    bankingSensitive: false,
    affects: [14, 16],
  }, analyseDnsLookupNumericFamily),
  defineRecipe({
    id: 'nexus.create-require-from-path',
    description: 'module.createRequireFromPath(abs) becomes module.createRequire(abs) (DEP0130, removed in Node 16; createRequire needs Node 12.2). Only when the single argument is provably absolute: __filename, __dirname, a string starting with /, path.resolve(..), path.join/dirname of an absolute value, url.fileURLToPath(..), or a const of those, because createRequire throws on a relative path. Any other argument, a named import, a destructured require and module.constructor.createRequireFromPath are REVIEW: reported and NOT rewritten.',
    appliesTo: 16,
    risk: 'low',
    bankingSensitive: false,
    outputFloor: '12.2.0',
    affects: [14],
  }, analyseCreateRequireFromPath),
];
