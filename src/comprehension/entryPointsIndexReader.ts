import * as path from 'path';
import * as fs from 'fs';
import { EntryPoint, EntryPointsIndex, EntryPointType } from './entryPointDetector';
import { unwrapArtifact } from './schema-versions';

/**
 * Query-side reader for `entry_points.json` (built by `EntryPointDetector` during
 * comprehension -- see `ISSUES_3_ROUTE_DECORATOR_EDGES_2026-09-07.md`,
 * `ISSUES_3_LIFESPAN_EDGES_2026-09-07.md`).
 *
 * Purpose-built for the symbol-hint-extraction gap
 * (`SYMBOL_HINT_EXTRACTION_EVIDENCE_2026-09-09.md`, Option 3): an `orientation`-intent
 * question like "where's the entry point" names no literal identifier at all --
 * `extractSymbolHints()` legitimately has nothing real to extract, and no amount of
 * filtering a noisy or empty hint list can invent a target that was never in the question's
 * text. This resolves such questions directly to the repository's own already-detected
 * entry points instead, bypassing lexical extraction entirely for this one narrow case.
 * Modeled on `BehavioralPathSearcher`'s load()/isLoaded() pattern -- a small, synchronous,
 * optionally-injected reader that degrades to "nothing" when the artifact doesn't exist,
 * never throwing and never blocking the pipeline that injects it.
 */
export class EntryPointsIndexReader {
    private index: EntryPointsIndex | null = null;

    load(repoguideDir: string): void {
        const indexPath = path.join(repoguideDir, 'understanding', 'entry_points.json');
        if (!fs.existsSync(indexPath)) {
            return;
        }
        try {
            const parsed = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
            this.index = unwrapArtifact<EntryPointsIndex>(parsed);
        } catch {
            this.index = null;
        }
    }

    isLoaded(): boolean {
        return this.index !== null;
    }

    /**
     * The repository's own primary bootstrap entry point(s) -- deliberately narrow, not
     * "every entry point." A real repo can have dozens of `http_route`/`event_handler`
     * entries (CraftConnect has 47 routes, 6 event handlers, 36 CLI scripts, as of 2026-09-13)
     * that are per-endpoint entry points, not "where the application itself starts" -- returning
     * all of them for a vague orientation question would just trade one kind of noise (generic
     * English words matching nothing) for another (an arbitrary flood of unrelated routes/
     * scripts matching everything). Priority, narrowest and most load-bearing first:
     *   1. `framework_lifespan` -- the ASGI/framework startup hook (`lifespan=`-style
     *      registration, issue #3 sub-capability 2). The single most direct real answer to
     *      "where do I start reading" when present, and there is normally at most one per app.
     *   2. `cli`-type entries whose symbol is `__main__` -- the bare Python bootstrap block,
     *      used only when no framework lifespan was detected (e.g. a non-ASGI app).
     * Everything else (`http_route`, `event_handler`, `background_task`, `service_method`,
     * `test`) is deliberately excluded here; those remain reachable through ordinary
     * symbol/file-hint or category-based retrieval for questions that actually name them.
     */
    getPrimaryEntryPoints(): EntryPoint[] {
        if (!this.index) {
            return [];
        }
        const lifespans = this.index.entryPoints.filter(ep => ep.type === PRIMARY_LIFESPAN_TYPE);
        if (lifespans.length > 0) {
            return lifespans;
        }
        return this.index.entryPoints.filter(ep => ep.type === 'cli' && ep.symbol === '__main__');
    }
}

const PRIMARY_LIFESPAN_TYPE: EntryPointType = 'framework_lifespan';
