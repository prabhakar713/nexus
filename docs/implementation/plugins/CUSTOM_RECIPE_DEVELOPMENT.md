# Custom Recipe Development

**Example Implementation:** `src/plugins/examples/custom-recipe-plugin.ts` (`org.legacy-buffer-alloc`)

Custom recipes use `defineRecipe(meta, analyse)` and `SiteBuilder` (`src/core/edit.ts`), preserving comments and leaving shadowed local declarations as `REVIEW`.
