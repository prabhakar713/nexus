# Custom Transformation Development

**Runtime Method:** `EnterprisePluginRuntime.executePluginRecipe(pluginId, recipeId, file, code, opts)`

Transformations execute through Nexus `rewriteText()` (`src/core/recipe.ts`), enforce `'ast-transform'` permission, preserve comments/formatting outside edited AST spans, and require `opts.approved === true` when `recipe.risk !== 'low'`.
