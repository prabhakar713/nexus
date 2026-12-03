/**
 * Pattern matcher for `<declaringType> <methodName>(<args>)` specifications.
 * Adapted from OpenRewrite `rewrite-javascript` (`MethodMatcher`). Pure and sandbox-safe.
 */

export interface MethodDescriptor {
  declaringType: string;
  name: string;
  parameterTypes?: string[];
}

function globToRegExp(glob: string): RegExp {
  const escaped = glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.');
  return new RegExp(`^${escaped}$`);
}

export class MethodMatcher {
  private readonly typeRegex: RegExp;
  private readonly methodRegex: RegExp;
  private readonly anyPackage: boolean;
  private readonly argPatterns: string[];

  constructor(pattern: string) {
    const parenIdx = pattern.indexOf('(');
    if (parenIdx === -1) throw new Error(`Invalid MethodMatcher pattern (missing '('): ${pattern}`);
    const spaceIdx = pattern.lastIndexOf(' ', parenIdx);
    if (spaceIdx === -1) throw new Error(`Invalid MethodMatcher pattern (missing space): ${pattern}`);

    const typeSpec = pattern.slice(0, spaceIdx).trim();
    const methodSpec = pattern.slice(spaceIdx + 1).trim();
    const methodParen = methodSpec.indexOf('(');
    if (methodParen === -1 || !methodSpec.endsWith(')')) {
      throw new Error(`Invalid MethodMatcher method spec: ${methodSpec}`);
    }

    this.anyPackage = typeSpec === '*..*';
    this.typeRegex = globToRegExp(typeSpec);
    this.methodRegex = globToRegExp(methodSpec.slice(0, methodParen));

    const argsRaw = methodSpec.slice(methodParen + 1, -1).trim();
    if (argsRaw === '..') this.argPatterns = ['..'];
    else if (argsRaw === '') this.argPatterns = [];
    else this.argPatterns = argsRaw.split(',').map((a) => a.trim());
  }

  matches(method: MethodDescriptor): boolean {
    if (!this.anyPackage && !this.typeRegex.test(method.declaringType)) return false;
    if (!this.methodRegex.test(method.name)) return false;

    if (this.argPatterns.length === 1 && this.argPatterns[0] === '..') return true;
    const params = method.parameterTypes ?? [];
    if (params.length !== this.argPatterns.length) return false;
    return this.argPatterns.every((pat, i) => globToRegExp(pat).test(params[i]!));
  }
}
