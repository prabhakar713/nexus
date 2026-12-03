# Plugin Permission System

**Permissions:** `read-fs`, `write-fs`, `ast-transform`, `network`, `report`

- `registerCustomRule()` requires `read-fs`.
- `registerCustomRecipe()` requires `ast-transform`.
- `EnterprisePluginGovernancePolicy.maxAllowedPermissions` caps permissions at registration/activation time so a plugin cannot grant itself additional permissions.
