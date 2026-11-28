import type { SourceFile } from 'ts-morph';
import type { Site } from '../../core/edit.js';
import type { SuggestContext } from './types.js';

/**
 * nexus.suggest.events-listenercount (T37, DEP0033): an explicit NO-OP entry. events.listenerCount(emitter, type) -> emitter.listenerCount(type) is NOT suggested:
 * Node revoked the deprecation (v24.14.0 and v25.4.0, deprecations.json) and events.listenerCount still works on 24 (executed), so a rewrite would be churn (REJECTED R21).
 * The analyser reports nothing, ever. The entry exists so that nobody adds that rewrite; `nexus suggest` lists it with status no-op.
 */
export function analyseEventsListenerCount(_sf: SourceFile, _ctx?: SuggestContext): Site[] {
  return [];
}
