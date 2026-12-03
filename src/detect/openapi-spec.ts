import { parse as parseYaml } from 'yaml';

const SWAGGER2_LEGACY_KEYS = ['host', 'basePath', 'schemes', 'definitions', 'consumes', 'produces'] as const;

export interface OpenApiInspectResult {
  isOpenApi: boolean;
  version?: string;
  legacySwagger2: boolean;
  legacyKeys: string[];
}

/**
 * Pure OpenAPI / Swagger 2.0 spec detector (adapted from OpenRewrite rewrite-openapi).
 * Never reads files directly and never returns raw spec contents.
 */
export function inspectOpenApiSpec(filePath: string, content: string): OpenApiInspectResult {
  const isJson = filePath.toLowerCase().endsWith('.json');
  let doc: unknown;
  try {
    doc = isJson ? JSON.parse(content) : parseYaml(content);
  } catch {
    return { isOpenApi: false, legacySwagger2: false, legacyKeys: [] };
  }

  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) {
    return { isOpenApi: false, legacySwagger2: false, legacyKeys: [] };
  }

  const rec = doc as Record<string, unknown>;
  if (typeof rec.swagger === 'string' && rec.swagger.startsWith('2.')) {
    const legacyKeys = SWAGGER2_LEGACY_KEYS.filter((k) => k in rec);
    return {
      isOpenApi: true,
      version: rec.swagger,
      legacySwagger2: true,
      legacyKeys,
    };
  }

  if (typeof rec.openapi === 'string' && rec.openapi.startsWith('3.')) {
    return {
      isOpenApi: true,
      version: rec.openapi,
      legacySwagger2: false,
      legacyKeys: [],
    };
  }

  return { isOpenApi: false, legacySwagger2: false, legacyKeys: [] };
}
