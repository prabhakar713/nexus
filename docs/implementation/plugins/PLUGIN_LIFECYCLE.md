# Plugin Lifecycle

**Module:** `src/plugins/enterprise-runtime.ts` (`PluginLifecycleState`)

```mermaid
stateDiagram-v2
  [*] --> Discovered
  Discovered --> Validating
  Validating --> Incompatible: Policy or Semver Failure
  Validating --> Registered
  Registered --> Active: enable()
  Active --> Disabled: disable()
  Active --> Failed: Unhandled Plugin Exception
```
