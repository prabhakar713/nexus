import { Project } from 'ts-morph';

/**
 * The one way NEXUS creates a parser project. In memory (no file system), JavaScript allowed, and the TypeScript
 * default libraries are NOT loaded: they declare globals such as `crypto` (DOM) that would otherwise merge with, or
 * hide, a name the program declares itself and make binding proofs wrong. Parsing is per file (decision D10).
 */
export function newAnalysisProject(): Project {
  return new Project({ useInMemoryFileSystem: true, skipLoadingLibFiles: true, compilerOptions: { allowJs: true, checkJs: false } });
}
