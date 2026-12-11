import { FactRecord, FactType } from '../indexing/factTypes';
import { FactStore } from '../store/factStore';
import { EvidenceItem, SemanticCategory } from './evidencePacket';
import { confidenceToNumber, withNormalizedEvidenceFields } from './normalizedEvidence';
import {
    EvidenceProvider,
    EvidenceProviderCapabilities,
    EvidenceProviderRequest,
    EvidenceProviderResponse,
    ProviderContext,
    ProviderDecision,
    ProviderHealth,
    ProviderInitResult,
    ProviderReadinessStatus
} from './retrievalProvider';
import { toRepoRelativePath } from '../store/pathNormalization';

const FACT_TYPES = new Set<FactType>([
    'constant',
    'numeric_threshold',
    'list_literal',
    'list_count',
    'dict_literal',
    'string_literal',
    'prompt_template',
    'config_value',
    'environment_variable',
    'fallback_chain',
    'guard_clause',
    'dependency_injection',
    'instantiation',
    'import',
    'exported_symbol',
    'call_site',
    'calls_method',
    'implements_interface',
    'assignment',
    'parsed_condition'
]);

export class FactStoreProvider implements EvidenceProvider {
    readonly id = 'fact_store';
    readonly kind = 'fact_store' as const;
    readonly capabilities: EvidenceProviderCapabilities = {
        evidenceTypes: Array.from(FACT_TYPES),
        queryCategories: [
            'factual_lookup',
            'symbol_lookup',
            'dependency_analysis',
            'architectural_reasoning',
            'debugging',
            'repository_exploration',
            'engineering_decision_support',
            'multi_step_reasoning'
        ],
        supportsFreshness: false,
        supportsProvenance: true
    };

    private initialized = false;
    /** Evidence paths go through the one repo-relative converter (T-005). */
    private workspaceRoot: string | undefined;

    constructor(private readonly factStore: FactStore) {}

    async initialize(context: ProviderContext): Promise<ProviderInitResult> {
        this.initialized = true;
        this.workspaceRoot = context.repositoryContext.workspaceRoot;
        return { ready: true, diagnostics: [] };
    }

    async health(): Promise<ProviderHealth> {
        return {
            status: this.initialized ? 'ready' : 'degraded',
            diagnostics: this.initialized ? [] : [{ level: 'warn', providerId: this.id, message: 'FactStoreProvider has not been initialized.' }]
        };
    }

    async readiness(): Promise<ProviderReadinessStatus> {
        if (!this.initialized) {
            return { status: 'FAILED', diagnostics: [{ level: 'warn', providerId: this.id, message: 'FactStoreProvider has not been initialized.' }], backingArtifacts: ['facts'] };
        }
        try {
            const sample = await this.factStore.queryFacts({ limit: 1 });
            return {
                status: sample.length > 0 ? 'READY' : 'EMPTY',
                diagnostics: sample.length > 0 ? [] : [{ level: 'warn', providerId: this.id, message: 'FactStore is empty.' }],
                backingArtifacts: ['facts'],
                recordCount: sample.length
            };
        } catch (error) {
            return { status: 'FAILED', diagnostics: [{ level: 'error', providerId: this.id, message: error instanceof Error ? error.message : String(error) }], backingArtifacts: ['facts'] };
        }
    }

    canHandle(request: EvidenceProviderRequest): ProviderDecision {
        if (!request.retrievalPlan.providerIds.includes(this.id)) {
            return { canHandle: false, reason: 'Provider was not selected by the execution plan.' };
        }
        // Accept the base category OR the intent-widened one -- a real bug found live-
        // validating the symbol-hint-extraction fix (ISSUES_3_SYMBOL_HINT_EXTRACTION_2026-09-09.md);
        // see RetrievalPlan.intentCategory's doc comment for the full explanation.
        const acceptedCategory = this.capabilities.queryCategories.includes(request.category)
            || (request.retrievalPlan.intentCategory !== undefined && this.capabilities.queryCategories.includes(request.retrievalPlan.intentCategory));
        if (!acceptedCategory) {
            return { canHandle: false, reason: `FactStoreProvider does not handle ${request.category}.` };
        }
        return { canHandle: true };
    }

    async retrieve(request: EvidenceProviderRequest): Promise<EvidenceProviderResponse> {
        const startedAt = performance.now();
        try {
            const facts = await this.retrieveFacts(request);
            const items = dedupeFacts(facts)
                .slice(0, request.limits.maxItems)
                .map(fact => factToEvidenceItem(fact, this.id, this.workspaceRoot));
            const confidences = items.map(item => confidenceToNumber(item.confidence));
            return {
                providerId: this.id,
                status: items.length > 0 ? 'success' : 'empty',
                items,
                diagnostics: [{ level: 'info', providerId: this.id, message: `FactStoreProvider returned ${items.length} facts.` }],
                metadata: {
                    latencyMs: performance.now() - startedAt,
                    sourceCount: items.length,
                    confidenceRange: confidenceRange(confidences)
                }
            };
        } catch (error) {
            return {
                providerId: this.id,
                status: 'failed',
                items: [],
                diagnostics: [{ level: 'error', providerId: this.id, message: error instanceof Error ? error.message : String(error) }],
                metadata: { latencyMs: performance.now() - startedAt, sourceCount: 0 }
            };
        }
    }

    async shutdown(): Promise<void> {
        this.initialized = false;
    }

    private async retrieveFacts(request: EvidenceProviderRequest): Promise<FactRecord[]> {
        const excludeRoles = request.retrievalPlan.excludedRoles;
        const maxItems = request.limits.maxItems;
        const results: FactRecord[] = [];
        const queryTerms = queryTermsFor(request.query);
        const symbols = unique([...request.targets.symbols, ...queryTerms.identifierTerms]);

        for (const symbol of symbols) {
            results.push(...await this.factStore.findBySymbol(symbol, { excludeRoles, limit: maxItems }));
        }
        for (const filePath of request.targets.files) {
            results.push(...await this.factStore.queryFacts({ filePath, excludeRoles, limit: maxItems }));
        }

        // Live-tested bug this fixes: a "requiredEvidence" alias like "fact evidence"
        // expands to nearly every FactType, and each type's findByType() call was pushed
        // straight into `results` unranked, ordered only by confidence/filePath -- so
        // whichever type happens to iterate first (e.g. "constant") fills the entire
        // maxItems budget with query-irrelevant facts before the real scored candidate
        // pool below is ever appended, and the final dedupe+slice(maxItems) in retrieve()
        // keeps only that first, irrelevant batch. Fix: score this bulk-fill through the
        // exact same scoreFact/compareFacts ranking the candidate pool already uses
        // (rankFactsByRelevance, extracted from that existing logic, not new scoring)
        // before merging it in, so a query like "confidence_threshold" surfaces the real
        // self.confidence_threshold fact instead of 50 unrelated constants.
        const bulkFillCandidates: FactRecord[] = [];
        for (const preferred of expandPreferredFactTypes(request.retrievalPlan.preferredEvidenceTypes)) {
            bulkFillCandidates.push(...await this.factStore.findByType(preferred, { excludeRoles, limit: maxItems }));
        }
        results.push(...rankFactsByRelevance(bulkFillCandidates, queryTerms.tokens, maxItems));

        const candidateFacts = await this.factStore.queryFacts({ excludeRoles, limit: 500 });
        results.push(...rankFactsByRelevance(candidateFacts, queryTerms.tokens, maxItems));
        return results;
    }
}

/** Scores `facts` against `tokens` (via scoreFact), drops non-matches, and returns
 * the top `maxItems` ranked by score (ties broken by compareFacts) -- the same
 * ranking logic the candidate-pool path always used, now shared with the
 * preferred-type bulk-fill in retrieveFacts() so neither path can dump
 * unranked results ahead of a real relevance signal. */
function rankFactsByRelevance(facts: FactRecord[], tokens: string[], maxItems: number): FactRecord[] {
    return facts
        .map(fact => ({ fact, score: scoreFact(fact, tokens) }))
        .filter(result => result.score > 0)
        .sort((a, b) => b.score - a.score || compareFacts(a.fact, b.fact))
        .slice(0, maxItems)
        .map(result => result.fact);
}

const PREFERRED_FACT_TYPE_ALIASES: Record<string, FactType[]> = {
    'fact evidence': Array.from(FACT_TYPES),
    'source span evidence': ['call_site', 'calls_method', 'assignment', 'import', 'exported_symbol'],
    'fallback order facts': ['fallback_chain', 'guard_clause'],
    'instantiation details': ['instantiation'],
    'DI parameters': ['dependency_injection'],
    'exact prompt string': ['prompt_template', 'string_literal'],
    'configuration keys': ['config_value', 'environment_variable'],
    'fallback/guard facts': ['fallback_chain', 'guard_clause'],
    'call_site': ['call_site'],
    'dependency facts': ['call_site', 'calls_method', 'dependency_injection', 'instantiation', 'import'],
    'flow evidence': ['call_site', 'calls_method', 'fallback_chain', 'guard_clause', 'assignment']
};

const QUERY_STOPWORDS = new Set([
    'what', 'where', 'which', 'does', 'this', 'that', 'project', 'file', 'files', 'define', 'defines',
    'implemented', 'implementation', 'frontend', 'backend', 'responsibilities', 'responsibility', 'from',
    'into', 'with', 'the', 'and', 'for', 'how', 'why', 'are', 'is', 'api', 'endpoint', 'service', 'logic',
    'context', 'load', 'stores', 'table', 'database', 'display', 'order', 'orders'
]);

interface QueryTerms {
    tokens: string[];
    identifierTerms: string[];
}

function expandPreferredFactTypes(preferredEvidenceTypes: string[]): FactType[] {
    const expanded: FactType[] = [];
    for (const preferred of preferredEvidenceTypes) {
        if (FACT_TYPES.has(preferred as FactType)) {
            expanded.push(preferred as FactType);
            continue;
        }
        expanded.push(...(PREFERRED_FACT_TYPE_ALIASES[preferred] ?? []));
    }
    return unique(expanded);
}

function queryTermsFor(query: string): QueryTerms {
    const raw = query.match(/[A-Za-z_$][A-Za-z0-9_$]*|\/[A-Za-z0-9_.$/:{}-]+/g) ?? [];
    const tokens = unique(raw.flatMap(token => splitIdentifier(token)))
        .map(token => token.toLowerCase())
        .filter(token => token.length > 1 && !QUERY_STOPWORDS.has(token));
    const identifierTerms = unique(raw
        .filter(token => /[_$A-Z/.-]/.test(token) || token.length > 3)
        .flatMap(token => [token, token.replace(/^\//, ''), token.replace(/[^A-Za-z0-9_$]/g, '_')])
        .filter(token => token.length > 1 && !QUERY_STOPWORDS.has(token.toLowerCase())));
    return { tokens, identifierTerms };
}

function splitIdentifier(value: string): string[] {
    return value
        .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
        .split(/[^A-Za-z0-9_$]+|_/)
        .filter(Boolean);
}

function scoreFact(fact: FactRecord, tokens: string[]): number {
    if (tokens.length === 0) return 0;
    const haystack = [
        fact.filePath,
        fact.symbol ?? '',
        fact.factType,
        fact.valueKind,
        fact.sourceText,
        typeof fact.value === 'string' ? fact.value : JSON.stringify(fact.value)
    ].join('\n').toLowerCase();
    return tokens.reduce((score, token) => score + occurrences(haystack, token), 0);
}

function occurrences(haystack: string, needle: string): number {
    let count = 0;
    let index = haystack.indexOf(needle);
    while (index !== -1) {
        count++;
        index = haystack.indexOf(needle, index + needle.length);
    }
    return count;
}

function compareFacts(a: FactRecord, b: FactRecord): number {
    return a.filePath.localeCompare(b.filePath) ||
        a.startLine - b.startLine ||
        a.endLine - b.endLine ||
        a.factType.localeCompare(b.factType) ||
        a.factId.localeCompare(b.factId);
}

function unique<T>(values: T[]): T[] {
    return Array.from(new Set(values));
}
function factToEvidenceItem(fact: FactRecord, providerId: string, workspaceRoot: string | undefined): EvidenceItem {
    const file = toRepoRelativePath(fact.filePath, workspaceRoot);
    const content = fact.sourceText || String(fact.value);
    return withNormalizedEvidenceFields({
        id: fact.factId,
        file,
        startLine: fact.startLine,
        endLine: fact.endLine,
        role: fact.role,
        factId: fact.factId,
        unitId: fact.unitId,
        symbol: fact.symbol,
        type: fact.factType,
        content,
        retrieval_signal: 'fact_store_direct',
        semanticCategory: SemanticCategory.BEHAVIOR,
        score: confidenceToNumber(fact.confidence),
        confidence: fact.confidence,
        extractionMethod: fact.extractionMethod
    }, {
        providerId,
        evidenceType: fact.factType,
        freshness: 'unknown',
        provenance: {
            providerId,
            source: 'FactStore',
            sourceId: fact.factId,
            sourceType: fact.factType,
            confidence: fact.confidence,
            metadata: {
                unitId: fact.unitId,
                subjectUuid: fact.subjectUuid,
                objectUuid: fact.objectUuid,
                valueKind: fact.valueKind,
                diagnostics: fact.diagnostics
            }
        },
        canonicalSource: {
            providerId,
            file,
            startLine: fact.startLine,
            endLine: fact.endLine,
            symbol: fact.symbol,
            sourceId: fact.factId,
            sourceType: fact.factType
        }
    });
}

/** Deterministic serialization with sorted object keys, so two structurally
 * identical `value`s always produce the same string regardless of property
 * order. `value` is `unknown` on a FactRecord (a parsed primitive, array, or
 * object), so a plain JSON.stringify could otherwise key two identical dict
 * facts differently on property-order alone. */
function stableSerializeValue(value: unknown): string {
    return JSON.stringify(sortForStableSerialize(value));
}

function sortForStableSerialize(value: unknown): unknown {
    if (Array.isArray(value)) {
        return value.map(sortForStableSerialize);
    }
    if (value && typeof value === 'object') {
        const record = value as Record<string, unknown>;
        return Object.keys(record).sort().reduce<Record<string, unknown>>((acc, key) => {
            acc[key] = sortForStableSerialize(record[key]);
            return acc;
        }, {});
    }
    return value;
}

/**
 * Collapses facts that are identical in everything a (non-unit-scoped)
 * fact/evidence consumer sees -- keyed on file/startLine/endLine/symbol/
 * factType/value, NOT factId. Live-verified against CraftConnect's real
 * facts.db: the same source line is stored once per enclosing logical unit
 * (e.g. `self.confidence_threshold = 0.55` extracted for both the
 * CustomizationInterviewAgent class unit and its __init__ method unit),
 * producing rows that differ only in unitId/factId/subject_uuid -- 4,029
 * such groups, 10.7% of all facts, every one pure unit-axis with zero
 * consumer-visible field differences. The old factId key (a hash that
 * embeds unitId) treated these as distinct and let both through, so
 * get_facts returned the same fact 2-4x.
 *
 * `value` is REQUIRED in the key, not incidental: 2,339 real groups share
 * file/line/symbol/factType but carry DIFFERENT values (e.g. two distinct
 * call_sites `str(uuid4())` and `uuid4()` on mission_coordinator.py:51) --
 * dropping `value` would wrongly merge genuinely-distinct facts. First
 * occurrence wins, preserving the higher-ranked representative established
 * by rankFactsByRelevance (moot today since dup rows are byte-identical,
 * but the correct semantics).
 */
function dedupeFacts(facts: FactRecord[]): FactRecord[] {
    const seen = new Set<string>();
    const out: FactRecord[] = [];
    for (const fact of facts) {
        // Delimiter is a null char: it never appears in a file path, symbol,
        // factType, or JSON serialization, so fields cannot run together
        // ambiguously across boundaries the way a plain-space join could (a
        // path ending in " 65" then a startLine of 65 would otherwise collide).
        const key = [
            fact.filePath,
            fact.startLine,
            fact.endLine,
            fact.symbol ?? '',
            fact.factType,
            stableSerializeValue(fact.value)
        ].join('\u0000');
        if (seen.has(key)) {
            continue;
        }
        seen.add(key);
        out.push(fact);
    }
    return out;
}

function confidenceRange(values: number[]): [number, number] | undefined {
    if (values.length === 0) {
        return undefined;
    }
    return [Math.min(...values), Math.max(...values)];
}