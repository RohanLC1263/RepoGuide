import { EvidenceItem, EvidencePacket } from './evidencePacket';
import {
    findLocalPathLeaks,
    isPathGuardStrict,
    LocalPathLeakError,
    redactLocalPaths,
    toRepoRelativeEvidenceId,
    toRepoRelativePath
} from '../store/pathNormalization';

/**
 * Runtime guard against absolute local paths in evidence (T-005, ledger #88/#108).
 *
 * Producers build ids and file fields with `toRepoRelativePath`; this guard is the net behind
 * them at the two places every evidence item passes on its way out: the RetrievalOrchestrator
 * (which also feeds the MCP raw-evidence tools directly) and the EvidencePacketBuilder (which
 * feeds the prompt, the answer and `gather_evidence`). In strict mode (tests) a leak throws so
 * a regressing producer fails loudly; in production the item is re-keyed and redacted and one
 * warning is logged, because a broken id is better than a leaked path.
 */

type MaybeNormalized = EvidenceItem & {
    provenance?: { sourceId?: string };
    canonicalSource?: { file?: string; sourceId?: string };
};

const STRUCTURAL_ID_FIELDS = ['id', 'unitId', 'factId'] as const;

function itemLeaks(item: MaybeNormalized, repoRoot: string | undefined): string[] {
    const leaks: string[] = [];
    for (const field of STRUCTURAL_ID_FIELDS) {
        const value = item[field];
        if (typeof value === 'string') { leaks.push(...findLocalPathLeaks(value, repoRoot, true)); }
    }
    if (typeof item.file === 'string') { leaks.push(...findLocalPathLeaks(item.file, repoRoot, true)); }
    if (item.provenance?.sourceId) { leaks.push(...findLocalPathLeaks(String(item.provenance.sourceId), repoRoot, true)); }
    if (item.canonicalSource?.file) { leaks.push(...findLocalPathLeaks(item.canonicalSource.file, repoRoot, true)); }
    if (item.canonicalSource?.sourceId) { leaks.push(...findLocalPathLeaks(String(item.canonicalSource.sourceId), repoRoot, true)); }
    if (typeof item.content === 'string') { leaks.push(...findLocalPathLeaks(item.content, repoRoot, false)); }
    return leaks;
}

function sanitizeItem<T extends MaybeNormalized>(item: T, repoRoot: string | undefined): T {
    const out: T = { ...item };
    for (const field of STRUCTURAL_ID_FIELDS) {
        const value = out[field];
        if (typeof value === 'string') { (out as any)[field] = toRepoRelativeEvidenceId(value, repoRoot); }
    }
    if (typeof out.file === 'string') { out.file = toRepoRelativePath(out.file, repoRoot); }
    if (out.provenance) {
        out.provenance = { ...out.provenance };
        if (out.provenance.sourceId) { out.provenance.sourceId = toRepoRelativeEvidenceId(String(out.provenance.sourceId), repoRoot); }
    }
    if (out.canonicalSource) {
        out.canonicalSource = { ...out.canonicalSource };
        if (out.canonicalSource.file) { out.canonicalSource.file = toRepoRelativePath(out.canonicalSource.file, repoRoot); }
        if (out.canonicalSource.sourceId) { out.canonicalSource.sourceId = toRepoRelativeEvidenceId(String(out.canonicalSource.sourceId), repoRoot); }
    }
    if (typeof out.content === 'string') { out.content = redactLocalPaths(out.content, repoRoot); }
    return out;
}

/** Guards a list of evidence items; returns the list unchanged when it is clean. */
export function guardEvidenceItems<T extends EvidenceItem>(
    items: T[],
    repoRoot: string | undefined,
    where: string,
    warn?: (message: string) => void
): T[] {
    let leaked = 0;
    const out = items.map(item => {
        const leaks = itemLeaks(item, repoRoot);
        if (leaks.length === 0) { return item; }
        if (isPathGuardStrict()) { throw new LocalPathLeakError(`${where} item`, leaks); }
        leaked++;
        return sanitizeItem(item, repoRoot);
    });
    if (leaked > 0) {
        (warn ?? (m => console.warn(m)))(`[PathGuard] ${where}: ${leaked} evidence item(s) carried an absolute local path; re-keyed to repo-relative and redacted (T-005).`);
    }
    return out;
}

function guardText(text: string, repoRoot: string | undefined, where: string): string {
    const leaks = findLocalPathLeaks(text, repoRoot, false);
    if (leaks.length === 0) { return text; }
    if (isPathGuardStrict()) { throw new LocalPathLeakError(where, leaks); }
    return redactLocalPaths(text, repoRoot);
}

/** Guards a whole packet: items, facts, the selection's file and the composed text lists. */
export function guardEvidencePacket(
    packet: EvidencePacket,
    repoRoot: string | undefined,
    warn?: (message: string) => void
): EvidencePacket {
    const guarded: EvidencePacket = {
        ...packet,
        items: guardEvidenceItems(packet.items, repoRoot, 'EvidencePacketBuilder', warn),
        facts: guardEvidenceItems(packet.facts, repoRoot, 'EvidencePacketBuilder', warn),
        gaps: packet.gaps.map(g => guardText(g, repoRoot, 'EvidencePacketBuilder gap')),
        diagnostics: packet.diagnostics.map(d => guardText(d, repoRoot, 'EvidencePacketBuilder diagnostic')),
        coverage: packet.coverage.map(c => guardText(c, repoRoot, 'EvidencePacketBuilder coverage'))
    };
    if (packet.selection) {
        guarded.selection = { ...packet.selection, file: toRepoRelativePath(packet.selection.file, repoRoot) };
    }
    // The plan and the impact assessment are planner state carried along, not evidence: the
    // explain-selection plan names the editor's absolute file, for instance. They are not
    // shown to the model, so they are redacted in every mode rather than thrown on.
    guarded.plan = redactValue(packet.plan, repoRoot);
    if (packet.impactAssessment !== undefined) {
        guarded.impactAssessment = redactValue(packet.impactAssessment, repoRoot);
    }
    return guarded;
}

function mapStrings(value: unknown, fn: (s: string) => string): unknown {
    if (typeof value === 'string') { return fn(value); }
    if (Array.isArray(value)) { return value.map(v => mapStrings(v, fn)); }
    if (value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
        const out: Record<string, unknown> = {};
        for (const [k, inner] of Object.entries(value as Record<string, unknown>)) { out[k] = mapStrings(inner, fn); }
        return out;
    }
    return value;
}

/** Redacts the repository root and home directory in every string of a plain value; never throws. */
export function redactValue<T>(value: T, repoRoot: string | undefined): T {
    return mapStrings(value, s => redactLocalPaths(s, repoRoot)) as T;
}

/**
 * Guards a value about to leave through the MCP server: every string in it (response text,
 * embedded resources, structured content, error text) is checked for the repository root and
 * the home directory.
 */
export function guardOutboundValue<T>(value: T, repoRoot: string | undefined, where: string): T {
    return mapStrings(value, s => guardText(s, repoRoot, where)) as T;
}
