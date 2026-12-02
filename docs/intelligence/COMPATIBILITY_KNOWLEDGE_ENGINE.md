# Compatibility Knowledge Engine

**Module:** `src/compat/knowledge-engine.ts` (`CompatibilityKnowledgeEngine`, `getCompatibilityKnowledgeEngine`)

Unifies `data/knowledge-base.json`, `ALL_RULES` (`NX-R001`..`NX-R065` in `src/detect/rules.ts`), `DETECT_RULE_TO_RECIPES` (`src/compat/analyzer.ts`), and `resolveVersionTransition` (`src/intelligence/version-model.ts`) for **Node.js 14, 16, 18, 20, 22 -> Node.js 24**.

## Rule Structure

Every `KnowledgeRule` exposes:
- `sourceMajors`, `targetMajor`, `introducedIn`
- `affectedApiOrPackage`, `applicableFrameworkVersions`
- `breakingChange`, `detectionConditions`, `recommendedResolution`
- `automationStrategy` (`fully-automatic` | `automatic-with-approval` | `assisted-manual` | `manual-only`)
- `validationStrategy`, `officialEvidence`, `confidence`
- `intermediateNodeRequired` (explicitly `true` for Node 14 and Node 16 paths)
