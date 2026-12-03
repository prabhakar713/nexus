# False-Positive Handling (`FALSE_POSITIVE_HANDLING.md`)

## Safeguards Implemented in [src/ast/intelligence.ts](file:///Users/BOSS/Downloads/NBD-X/nexus/src/ast/intelligence.ts)
1. **Comments & String Literals:** AST `forEachDescendant` visits only syntax nodes; comments (`// new Buffer(...)`) and string literals (`"new Buffer(...)"`) never match.
2. **Shadowed & User-Defined Variables:** `resolveExpression()` + `declarationsOf()` proves bindings; locally declared `class Buffer {}` or parameter `NodeBuffer` returns `'local'` and is ignored.
3. **Unreachable `if (false)` / `if (0)` Branches:** `isInsideUnreachableIfFalse()` suppresses dead literal branches.
4. **Property Keys & Non-Global Members:** `obj.require` / `{ __dirname: '...' }` are excluded by checking `Node.isPropertyAccessExpression` / `Node.isPropertyAssignment` parent positions.
5. **Test, Mock & Fixture Context:** Files matching `test/`, `__tests__/`, `*.test.*`, `*.spec.*`, `__mocks__/`, `fixtures/` are marked `isTestOrMock: true` and downgraded from `SAFE` to `REVIEW`.
6. **Valid Modern Alternatives:** `Buffer.from()`, `Buffer.alloc()`, and `aes-256-gcm` do not trigger deprecation or weak-cipher rules.
