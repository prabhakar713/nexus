# AST Test Coverage (`AST_TEST_COVERAGE.md`)

## Test Suite: [test/ast-intelligence.test.ts](file:///Users/BOSS/Downloads/NBD-X/nexus/test/ast-intelligence.test.ts) (5/5 Passing)
- **Aliased & Destructured Imports + False Positives:** `const { Buffer: NodeBuffer } = require("node:buffer")` flags `new NodeBuffer(...)` as `SAFE`, while `NodeBuffer.from()`, comments, strings, `if (false)`, `class Buffer {}`, and shadowed parameter `NodeBuffer` produce `0` false positives.
- **CJS-in-ESM, DEP0190 & OpenSSL 3 across JS/TS/JSX/TSX:** Verifies `NX-AST-CJS-IN-ESM`, `NX-AST-CHILD-PROCESS-SHELL`, `NX-AST-CRYPTO-WEAK-CIPHER` (`bf-cbc` positive, `aes-256-gcm` negative), and `.tsx` JSX parsing.
- **Test/Mock Downgrade & Malformed Syntax:** Verifies `test/legacy.test.js` -> `isTestOrMock: true`, `confidence: 'REVIEW'`, and `broken.ts` syntax error capture without crashing.
- **v2 Integration:** Verifies `NX-AST-BUFFER-CTOR` flows into `analyzeCompatibilityV2()` without duplicates.
- **120-File Monorepo Benchmark:** Verifies pre-filter (`114/120` skipped) and warm cache (`6/6` hits).
