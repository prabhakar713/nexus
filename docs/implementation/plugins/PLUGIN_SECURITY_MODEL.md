# Plugin Security Model

**Modules:** `src/plugins/manager.ts`, `src/plugins/enterprise-runtime.ts`, `src/plugins/sandbox-runner.ts`

## Trust Boundaries & Honest Limitations

- Registration (`nexus plugins register`, `validate`) never imports or executes plugin code.
- Third-party plugins are treated as untrusted; governance `allowlist`, `denylist`, `approvedPublishers`, and `maxAllowedPermissions` constrain activation.
- In-process JS execution isolates exceptions (`Failed` state) and redacts secrets (`redactSecrets`), but does **not** provide OS-level kernel isolation for untrusted code; strong isolation requires container/process sandboxing.
