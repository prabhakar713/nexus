import { defineRecipe, type Recipe } from '../core/recipe.js';
import { analyseAddNewToNodeClasses } from './t35-add-new.js';
import { analyseCryptoHashCtor } from './t35-crypto-hash-ctor.js';
import { analyseRsaPssOptions } from './t35-rsa-pss-options.js';
import { analyseProcessMainModule } from './t35-process-mainmodule.js';
import { analyseSysToUtil } from './t35-sys-to-util.js';

const AFFECTS = [14, 16, 18, 20, 22];

/** T35: five new SAFE code recipes from the capability catalogue. Registered by spreading this list into RECIPES (src/recipes/index.ts). */
export const T35_RECIPES: Recipe[] = [
  defineRecipe({
    id: 'nexus.add-new-to-node-classes',
    description: 'zlib.Gzip(), Gunzip(), Deflate(), DeflateRaw(), Inflate(), InflateRaw(), Unzip(), repl.REPLServer() and http.Agent() called without new get new (DEP0184, DEP0185, DEP0195). Only a plain namespace/default/require binding of node:zlib, node:repl or node:http is rewritten. Named imports, destructured requires, a direct require(...).Class() call, optional calls and repl.Recoverable (which returns undefined without new) are REVIEW and left unchanged.',
    appliesTo: 24,
    risk: 'low',
    bankingSensitive: false,
    affects: AFFECTS,
  }, analyseAddNewToNodeClasses),
  defineRecipe({
    id: 'nexus.crypto-hash-ctor',
    description: 'new crypto.Hash(alg[, options]) becomes crypto.createHash(...) and new crypto.Hmac(alg, key[, options]) or crypto.Hmac(...) becomes crypto.createHmac(...) (DEP0179, DEP0181). Only with the right argument count, no spread and a namespace/default/require binding of node:crypto. Named imports, destructured requires, wrong arity and subclasses (class X extends crypto.Hash) are REVIEW and left unchanged.',
    appliesTo: 22,
    risk: 'low',
    bankingSensitive: false,
    affects: AFFECTS,
  }, analyseCryptoHashCtor),
  defineRecipe({
    id: 'nexus.rsa-pss-options',
    description: "crypto.generateKeyPair and generateKeyPairSync with the literal 'rsa-pss' and an object-literal options argument: hash becomes hashAlgorithm and mgf1Hash becomes mgf1HashAlgorithm (DEP0154; the old names are removed in Node 25). A shorthand { hash } keeps its value. The new names need Node 16.10, so a project that runs on an older Node gets REVIEW instead. Options held in a variable, spread, both spellings present and other key types are REVIEW and left unchanged.",
    appliesTo: 20,
    risk: 'low',
    bankingSensitive: false,
    outputFloor: '16.10.0',
    affects: AFFECTS,
  }, analyseRsaPssOptions),
  defineRecipe({
    id: 'nexus.process-mainmodule',
    description: 'process.mainModule becomes require.main (DEP0138) in files that the project context proves are CommonJS. An ES module, an unknown module system, a file with import/export syntax, a file that declares its own require, an assignment to process.mainModule and element or destructured access are REVIEW and left unchanged.',
    appliesTo: 14,
    risk: 'low',
    bankingSensitive: false,
    affects: AFFECTS,
  }, analyseProcessMainModule),
  defineRecipe({
    id: 'nexus.sys-to-util',
    description: "The module specifier 'sys' or 'node:sys' becomes 'util' in import, export-from, dynamic import and require (DEP0025). The two modules are the same object. A file that also names 'sys' elsewhere (jest.mock('sys'), proxyquire stubs, require.resolve) is REVIEW and left unchanged. ./sys and sys-info are never touched.",
    appliesTo: 14,
    risk: 'low',
    bankingSensitive: false,
    affects: AFFECTS,
  }, analyseSysToUtil),
];
