/** Metadata-only planning for the Nexus reviewer. No file contents, I/O or model calls. */
export type ReviewAgent = 'correctness' | 'security' | 'migration' | 'banking' | 'dependencies' | 'infrastructure' | 'events' | 'tests';
export interface ReviewPlan {
  schema: 1;
  status: 'planned' | 'incomplete' | 'nothing-to-review';
  agents: ReviewAgent[];
  reviewableCount: number;
  skippedCount: number;
  reviewExecuted: false;
  canWriteFiles: false;
  requiresHumanApproval: boolean;
}
const ORDER: readonly ReviewAgent[] = ['correctness', 'security', 'migration', 'banking', 'dependencies', 'infrastructure', 'events', 'tests'];
const SOURCE = /\.(?:[cm]?[jt]s|[jt]sx)$/i;
const PROTECTED = /^(?:\.env(?:\..*)?|\.npmrc|\.git|node_modules|dist|build|coverage|credentials(?:\..*)?|secrets?(?:\..*)?)$|\.(?:pem|key|p12|pfx)$/i;
function normalize(raw: string): string | undefined {
  const value = raw.replace(/\\/g, '/');
  if (!value || value.startsWith('/') || /^[a-z]:/i.test(value) || /[\u0000-\u001f\u007f]/.test(value)) return undefined;
  const parts = value.split('/');
  if (parts.some(part => !part || part === '.' || part === '..' || PROTECTED.test(part))) return undefined;
  return value;
}
/** A plan describes requested checks, never completed checks or approval. Unknown paths are counted, not echoed. */
export function planReview(paths: readonly string[]): ReviewPlan {
  const selected = new Set<ReviewAgent>();
  const seen = new Set<string>();
  let reviewableCount = 0;
  let skippedCount = 0;
  for (const raw of paths) {
    const file = normalize(raw);
    if (!file) { skippedCount++; continue; }
    if (seen.has(file)) continue;
    seen.add(file);
    const name = file.split('/').at(-1)!;
    const matches: ReviewAgent[] = [];
    if (SOURCE.test(name)) matches.push('correctness', 'security', 'migration');
    if (/^(?:package(?:-lock)?\.json|pnpm-lock\.yaml|yarn\.lock)$/i.test(name)) matches.push('dependencies', 'migration', 'security');
    if (/^(?:Dockerfile(?:\..*)?|Jenkinsfile(?:\..*)?|(?:docker-)?compose\.[ya]ml|\.nvmrc|\.node-version)$/i.test(name) || /(?:^|\/)(?:deploy|helm|k8s|\.github\/workflows)\//i.test(file) && /\.ya?ml$/i.test(name)) matches.push('infrastructure', 'migration', 'security');
    if (matches.length === 0) { skippedCount++; continue; }
    if (/(?:^|[\/_.-])(?:payments?|transfers?|transactions?|ledger|balances?|auth|authorization)(?:[\/_.-]|$)/i.test(file)) matches.push('banking');
    if (/(?:^|[\/_.-])(?:events?|kafka|consumer|producer|messaging)(?:[\/_.-]|$)/i.test(file)) matches.push('events');
    if (/(?:^|\/)(?:tests?|__tests__)\/|\.(?:test|spec)\.[cm]?[jt]sx?$/i.test(file)) matches.push('tests');
    for (const agent of matches) selected.add(agent);
    reviewableCount++;
  }
  const agents = ORDER.filter(agent => selected.has(agent));
  return { schema: 1, status: skippedCount > 0 ? 'incomplete' : reviewableCount > 0 ? 'planned' : 'nothing-to-review', agents, reviewableCount, skippedCount, reviewExecuted: false, canWriteFiles: false, requiresHumanApproval: selected.has('banking') };
}
