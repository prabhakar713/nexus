/**
 * Vendored, bundled, and minified JS/TS detection.
 * Adapted from OpenRewrite `rewrite-javascript` (`IsVendoredOrBundled`)
 * with minified-bundle heuristics for safe pre-AST filtering.
 */

export interface VendoredCheckResult {
  vendored: boolean;
  reason?: string;
}

const VENDORED_SEGMENTS = new Set(['node_modules', 'bower_components', 'vendor', 'dist']);
const BUNDLE_FILE_RE = /\.(?:min|bundle)\.(?:[cm]?js|[cm]?ts|jsx|tsx)$/i;
const SOURCE_MAP_TRAILER_RE = /^(?:\/\/|\/\*)[#@]\s*sourceMappingURL=/;

export function detectVendoredOrBundled(relPath: string, text: string): VendoredCheckResult {
  const normalized = relPath.replace(/\\/g, '/');
  const segments = normalized.split('/');
  if (segments.some((seg) => VENDORED_SEGMENTS.has(seg))) {
    return { vendored: true, reason: 'vendored-or-generated-path' };
  }
  if (BUNDLE_FILE_RE.test(normalized)) {
    return { vendored: true, reason: 'minified-or-bundled-filename' };
  }

  const trimmedEnd = text.trimEnd();
  if (trimmedEnd.length > 0) {
    const lastNl = trimmedEnd.lastIndexOf('\n');
    const lastLine = (lastNl >= 0 ? trimmedEnd.slice(lastNl + 1) : trimmedEnd).trim();
    if (SOURCE_MAP_TRAILER_RE.test(lastLine)) {
      return { vendored: true, reason: 'source-mapping-url-trailer' };
    }
  }

  if (text.length >= 2000) {
    let newlines = 0;
    for (let i = 0; i < text.length; i++) {
      if (text.charCodeAt(i) === 10) newlines++;
    }
    const avgLineLength = text.length / (newlines + 1);
    if (avgLineLength > 500) {
      return { vendored: true, reason: 'minified-high-line-length' };
    }
  }

  return { vendored: false };
}
