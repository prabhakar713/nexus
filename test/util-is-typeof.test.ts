import { describe, it, expect } from 'vitest';
import { harness } from './recipe-harness.js';
import { newAnalysisProject } from '../src/core/project.js';
import { analyseUtilIsTypeof } from '../src/recipes/util-is-typeof.js';

const run = harness('nexus.util-is-typeof');
const U = "const util = require('util');\nconst x = foo();\n";
const rewrite = (stmt: string) => run('a.js', U + stmt + '\n').text.slice(U.length).trimEnd();

describe('util.isXxx typeof family -> typeof tests (T28)', () => {
  describe('each helper', () => {
    const cases: Array<[string, string]> = [
      ['util.isString(x);', "typeof x === 'string';"],
      ['util.isNumber(x);', "typeof x === 'number';"],
      ['util.isBoolean(x);', "typeof x === 'boolean';"],
      ['util.isSymbol(x);', "typeof x === 'symbol';"],
      ['util.isFunction(x);', "typeof x === 'function';"],
      ['util.isNull(x);', 'x === null;'],
      ['util.isUndefined(x);', 'x === undefined;'],
      ['util.isNullOrUndefined(x);', 'x === null || x === undefined;'],
      ['util.isObject(x);', "x !== null && typeof x === 'object';"],
      ['util.isPrimitive(x);', "x === null || (typeof x !== 'object' && typeof x !== 'function');"],
    ];
    for (const [input, expected] of cases) it(`${input} -> ${expected}`, () => expect(rewrite(input)).toBe(expected));
  });

  describe('parenthesisation', () => {
    it('none needed in an if condition, a return, an initializer and an argument', () => {
      expect(rewrite('if (util.isString(x)) { go(); }')).toBe("if (typeof x === 'string') { go(); }");
      expect(rewrite('const a = util.isNull(x);')).toBe('const a = x === null;');
      expect(rewrite('f(util.isNullOrUndefined(x));')).toBe('f(x === null || x === undefined);');
    });
    it('parentheses under ! and comparison and spread', () => {
      expect(rewrite('const a = !util.isString(x);')).toBe("const a = !(typeof x === 'string');");
      expect(rewrite('const a = util.isString(x) === true;')).toBe("const a = (typeof x === 'string') === true;");
      expect(rewrite('const a = [...util.isNull(x)];')).toBe('const a = [...(x === null)];');
    });
    it('a disjunction inside && is parenthesised, but not inside ||', () => {
      expect(rewrite('const a = ok && util.isNullOrUndefined(x);')).toBe('const a = ok && (x === null || x === undefined);');
      expect(rewrite('const a = ok || util.isNullOrUndefined(x);')).toBe('const a = ok || x === null || x === undefined;');
    });
    it('?? mixing is parenthesised for multi-part forms', () => {
      expect(rewrite('const a = b ?? util.isObject(x);')).toBe("const a = b ?? (x !== null && typeof x === 'object');");
    });
    it('a member call, an await and a nested family call are parenthesised', () => {
      expect(rewrite('util.isFunction(x).toString();')).toBe("(typeof x === 'function').toString();");
      expect(rewrite('util.isString(util.isNumber(x));')).toBe("typeof (typeof x === 'number') === 'string';");
    });
  });

  describe('operands', () => {
    it('a property chain is fine for a single-evaluation form, evaluated once', () => {
      expect(rewrite('util.isString(x.a.b);')).toBe("typeof x.a.b === 'string';");
      expect(rewrite('util.isNull(f(x));')).toBe('f(x) === null;');
    });
    it('a duplicating form with a non-identifier operand is REVIEW and unchanged', () => {
      for (const s of ['util.isNullOrUndefined(x.a);', 'util.isObject(f());', 'util.isPrimitive(x[0]);']) expect(rewrite(s)).toBe(s);
    });
    it('an operand that binds looser than the replacement is wrapped in parentheses (T35: was REVIEW; the catalogue case files and 40 executed before/after pairs on Node 16.20.2 show the wrapped form is equal)', () => {
      expect(rewrite('util.isString(a || b);')).toBe("typeof (a || b) === 'string';");
      expect(rewrite('util.isNull(a ? b : c);')).toBe('(a ? b : c) === null;');
      expect(rewrite('util.isUndefined(a || b);')).toBe('(a || b) === undefined;');
      expect(rewrite('async function f() { return util.isString(await get()); }')).toBe("async function f() { return typeof await get() === 'string'; }");
    });
    it('a duplicating form still refuses such an operand (it would be evaluated twice)', () => {
      for (const s of ['util.isObject(a || b);', 'util.isNullOrUndefined(a ? b : c);', 'util.isPrimitive(a || b);']) expect(rewrite(s)).toBe(s);
    });
    it('an undeclared identifier is REVIEW for typeof forms (typeof would hide the ReferenceError)', () => {
      const src = "const util = require('util');\nutil.isString(neverDeclared);\n";
      expect(run('a.js', src).text).toBe(src);
    });
    it('more or fewer than one argument, spread, a comment or a trailing comma are REVIEW', () => {
      for (const s of ['util.isString(x, y);', 'util.isString();', 'util.isString(...xs);', 'util.isString(/* c */ x);', 'util.isString(x,);']) expect(rewrite(s)).toBe(s);
    });
    it('a helper used as a value is REVIEW', () => {
      expect(rewrite('xs.filter(util.isString);')).toBe('xs.filter(util.isString);');
    });
    it('keeps comments elsewhere and the formatting inside the operand (blanks just inside the brackets go)', () => {
      expect(rewrite('if (util.isString(  x . a  )) { /* keep */ }')).toBe("if (typeof x . a === 'string') { /* keep */ }");
    });
  });

  describe('bindings', () => {
    it('named import, with the unused specifier removed', () => {
      const r = run('a.ts', "import { isString, inspect } from 'node:util';\nconst x = foo();\nif (isString(x)) inspect(x);\n");
      expect(r.text).toBe("import { inspect } from 'node:util';\nconst x = foo();\nif (typeof x === 'string') inspect(x);\n");
    });
    it('aliased named import', () => {
      expect(run('a.ts', "import { isNull as n } from 'util';\nconst x = foo();\nn(x);\n").text).toBe('const x = foo();\nx === null;\n');
    });
    it('destructured require is REVIEW', () => {
      const src = "const { isString } = require('util');\nconst x = foo();\nisString(x);\n";
      expect(run('a.js', src).text).toBe(src);
    });
    it('isDate, isError and isRegExp are never rewritten', () => {
      const src = "const util = require('util');\nconst x = foo();\nutil.isDate(x); util.isError(x); util.isRegExp(x);\n";
      expect(run('a.js', src).text).toBe(src);
    });
    it('a file that declares its own undefined is REVIEW for undefined forms only', () => {
      const src = "const util = require('util');\nfunction g(undefined) { return util.isUndefined(1); }\nconst x = foo();\nutil.isString(x);\n";
      const r = run('a.js', src);
      expect(r.text).toContain('util.isUndefined(1)');
      expect(r.text).toContain("typeof x === 'string'");
    });
  });

  describe('behaviour: the rewritten expression gives the same answer as the removed helper', () => {
    // Reference implementations of the removed Node <= 22 helpers (coverage-matrix CM-033..CM-038 record these as typeof tests).
    const ref: Record<string, (v: unknown) => boolean> = {
      isBoolean: (v) => typeof v === 'boolean',
      isNumber: (v) => typeof v === 'number',
      isString: (v) => typeof v === 'string',
      isSymbol: (v) => typeof v === 'symbol',
      isFunction: (v) => typeof v === 'function',
      isNull: (v) => v === null,
      isUndefined: (v) => v === undefined,
      isNullOrUndefined: (v) => v === null || v === undefined,
      isObject: (v) => typeof v === 'object' && v !== null,
      isPrimitive: (v) => v === null || (typeof v !== 'object' && typeof v !== 'function'),
    };
    const values: unknown[] = [0, 1, NaN, '', 'a', true, false, null, undefined, {}, [], () => 1, Symbol('s'), new Date(), /r/, 10n, new String('s'), Object.create(null)];
    for (const name of Object.keys(ref)) {
      it(`${name}`, () => {
        const out = run('a.js', `const util = require('util');\nmodule.exports = (v) => util.${name}(v);\n`).text;
        const body = out.replace("const util = require('util');\n", '');
        const m = { exports: null as unknown as (v: unknown) => boolean };
        new Function('module', body)(m);
        for (const v of values) expect(m.exports(v), `${name}(${String(typeof v)})`).toBe(ref[name]!(v));
      });
    }
  });
});

// HC-01 (audit): a replacement that starts with "(" must not fuse with a previous line that has no semicolon.
describe('statement start after a line without a semicolon (HC-01)', () => {
  const NOSEMI = "const util = require('util')\nlet count = 0\nutil.isNullOrUndefined(count) && console.log('n')\nconst x = 1\nutil.isPrimitive(x) || console.log('o')\n";
  it('the semicolon-less statements are left unchanged (REVIEW), nothing after a line without ";" starts with "("', () => {
    const r = run('a.js', NOSEMI);
    // line 3 is the only statement whose replacement starts with "(": it stays; line 5 starts with "x ===", cannot fuse, and is rewritten
    expect(r.text).toBe(NOSEMI.replace("util.isPrimitive(x) || console.log('o')", "x === null || (typeof x !== 'object' && typeof x !== 'function') || console.log('o')"));
    expect(r.text.split('\n').some((l) => l.startsWith('('))).toBe(false);
  });
  it('the REVIEW reason is statement-starts-with-paren, reported on line 3', () => {
    const sf = newAnalysisProject().createSourceFile('/a.js', NOSEMI);
    const review = analyseUtilIsTypeof(sf).filter((s) => s.confidence === 'REVIEW');
    expect(review.map((s) => [s.reason, s.startLine])).toEqual([['statement-starts-with-paren', 3]]);
  });
  it('the same code with semicolons is still rewritten (SAFE) and behaves the same', async () => {
    const withSemi = "const util = require('util');\nlet count = 0;\nutil.isNullOrUndefined(count) && console.log('n');\nconst x = 1;\nutil.isPrimitive(x) || console.log('o');\n";
    const out = run('a.js', withSemi).text;
    expect(out).toContain('(count === null || count === undefined) && console.log');
    expect(out).toContain("\nx === null || (typeof x !== 'object' && typeof x !== 'function') || console.log");
    expect(await runLogs(withSemi)).toEqual(await runLogs(out));
  });
  it('after a comment line, the previous statement decides (no semicolon: REVIEW; semicolon: SAFE)', () => {
    const no = "const util = require('util');\nlet c = 0\n// check it\nutil.isNullOrUndefined(c) && f()\n";
    expect(run('a.js', no).text).toBe(no);
    const yes = "const util = require('util');\nlet c = 0;\n// check it\nutil.isNullOrUndefined(c) && f();\n";
    expect(run('a.js', yes).text).toContain('(c === null || c === undefined) && f()');
  });
  it('after a function declaration that ends with "}" the statement is SAFE; after an object literal initializer that ends with "}" it is REVIEW', () => {
    const fn = "const util = require('util');\nlet c = 0;\nfunction g() {}\nutil.isNullOrUndefined(c) && f();\n";
    expect(run('a.js', fn).text).toContain('(c === null || c === undefined) && f()');
    const obj = "const util = require('util');\nlet c = 0;\nconst o = { a: 1 }\nutil.isNullOrUndefined(c) && f()\n";
    expect(run('a.js', obj).text).toBe(obj);
  });
  it('a first statement in a block or file is SAFE, and a call that is not at the start of the statement is not affected', () => {
    expect(run('a.js', "const util = require('util');\nfunction h(c) {\n  util.isNullOrUndefined(c) && f()\n}\n").text).toContain('{\n  (c === null || c === undefined) && f()');
    expect(run('a.js', "const util = require('util');\nlet c = 0\nconst y = util.isNullOrUndefined(c) && f()\n").text).toContain('const y = (c === null');
  });
  it('the hazard is real: the unsafe rewrite of the audit input parses as a call of the number 0 (checked on this Node, not copied)', async () => {
    const unsafe = "let count = 0\n(1 === 1) && 1\n";
    await expect(runLogs(unsafe)).rejects.toThrow(/is not a function/);
  });
});

async function runLogs(code: string): Promise<string[]> {
  const vm = await import('node:vm');
  const logs: string[] = [];
  const fn = (v: unknown): void => { logs.push(String(v)); };
  const ctx = vm.createContext({ console: { log: fn }, require: (m: string) => (m === 'util' ? { isNullOrUndefined: (v: unknown) => v === null || v === undefined, isPrimitive: (v: unknown) => v === null || (typeof v !== 'object' && typeof v !== 'function') } : {}), f: () => 0 });
  new vm.Script(code).runInContext(ctx);
  return logs;
}
