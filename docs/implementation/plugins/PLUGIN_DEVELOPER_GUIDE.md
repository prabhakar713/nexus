# Plugin Developer Guide

## CLI Toolkit Commands (`nexus plugins`)

- `nexus plugins create <pluginId> [--out <dir>] [--author <name>]` — generates `nexus-plugin.json` and `index.ts` starter template.
- `nexus plugins validate <manifestFile>` — validates manifest schema without executing code.
- `nexus plugins register <manifestFile>` — registers plugin (disabled by default).
- `nexus plugins enable <id>` / `disable <id>` / `inspect <id>` / `list` / `remove <id>`.
