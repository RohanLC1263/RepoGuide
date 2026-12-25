import * as path from 'path';
import { AnswererResult, AnswerRoute } from '../answerers/answererTypes';
import { relationsQuestionText } from '../answerers/relations/relationsAnswerer';
import { locateQuestionText } from '../answerers/locate/locateAnswerer';
import { existenceQuestionText } from '../answerers/existence/existenceAnswerer';
import { valueQuestionText, ValueQuestion } from '../answerers/value/valueAnswerer';
import { impactQuestionText, ImpactQuestion } from '../answerers/impact/impactAnswerer';
import { Briefing, ChangeBase } from '../changes/changeTypes';
import { MAX_CLAIMS_PER_CALL } from '../checker/claimChecker';
import { ClaimResult, Verdict } from '../checker/claimTypes';
import { resolveBase, resolveHead } from '../changes/rangeResolver';
import { EvidenceItem, EvidencePacket } from '../query/evidencePacket';
import { QueryEvidenceEntry } from '../query/queryEvidenceExporter';
import { processAskRepoguideTokens } from './askRepoguideTokenProcessor.js';
import { rankAndCapCitations } from './citationRanker.js';
import { trimEvidenceItemsForMcp } from './evidenceItemTrimmer.js';
import { buildGatherEvidenceMarkdown } from './gatherEvidenceMarkdownBuilder.js';
import { GATHER_EVIDENCE_MAX_PER_KIND } from './gatherEvidenceResponseBuilder.js';
import { GATHER_EVIDENCE_UI_URI } from './gatherEvidenceCardHtml.js';
import { buildLastChatEvidenceResponse } from './lastChatEvidenceResponseBuilder.js';
import { assessEvidenceRelevance } from './evidenceRelevance.js';
import { computeIndexAge } from './indexAge.js';
import { ArgName, buildEnvelope, Envelope, EnvelopeCoverage, EnvelopeStatus, MessageKey, messageFor, ToolName } from './envelope';
import { countStaleFiles, filesNamedIn, ManifestLookup, readSnapshot } from './snapshot';
import { DEPRECATION_REMOVAL } from './toolDefinitions';

/**
 * MCP v2 tool adapters (ADR-010, T-025). Each one turns arguments into the typed question the
 * existing answerer, briefing or retrieval path already takes, and wraps the result in the
 * envelope. No answer logic lives here: statuses are copied from the answerers, and the only
 * decisions are input checks (missing or blank argument, unsupported depth, unknown base) and the
 * no-index / no-model states, which are typed results, never error strings.
 *
 * A standalone module, separate from mcpServer.ts, so it can be unit-tested: mcpServer.ts runs
 * its heavyweight main() as a side effect of being imported.
 */

type ComputedOutput = { result: AnswererResult; text: string };

/** The QueryDispatcher methods the adapters call (the real dispatcher in the server; fakes in tests). */
export interface ToolDispatcher {
    computeLocate(question: string): Promise<ComputedOutput>;
    computeExistence(question: string): Promise<ComputedOutput>;
    computeRelations(question: string): Promise<ComputedOutput>;
    computeValue(question: string, typed?: ValueQuestion): Promise<ComputedOutput>;
    computeImpact(question: string, typed?: ImpactQuestion): Promise<ComputedOutput>;
    computeClaims(claims: unknown[]): Promise<ClaimResult[]>;
    query(question: string, history: undefined, onConfidence: (c: unknown) => Promise<void>): AsyncIterable<string>;
    gatherEvidencePacket(question: string): Promise<EvidencePacket>;
    retrieveRawEvidenceWithGaps(query: string, options: { seedFiles?: string[]; forceProviderIds?: string[] }): Promise<{ items: EvidenceItem[]; gaps: string[] }>;
}

export interface CoverageSource {
    /** Index manifest entries (language and role per file). */
    manifestEntries(): Array<{ relativePath: string; language: string; role: string }>;
    graphFiles(): number;
    graphNodes(): number;
    graphBuiltAt(): string | null;
    graphTestFilesWithFunctions(): number;
}

export interface ToolDeps {
    workspaceRoot: string;
    repoguideDir: string;
    serverVersion: string;
    /** null: no usable index for this folder (the server started without one). */
    index: null | {
        dispatcher: ToolDispatcher;
        manifest: ManifestLookup;
        coverage: CoverageSource;
    };
    buildBriefing(repoRoot: string, options: { base: ChangeBase; includeWorkingTree: boolean }): Promise<Briefing>;
    parseBase(value: string | undefined): ChangeBase;
    readChatEvidence(repoguideDir: string): Promise<QueryEvidenceEntry[]>;
    log?(message: string): void;
}

export interface ToolCallResult {
    content: Array<{ type: 'text'; text: string }>;
    isError?: boolean;
    structuredContent?: Record<string, unknown>;
    _meta?: Record<string, unknown>;
    /** The envelope, for in-process callers and tests (not sent: the server returns `content`). */
    envelope: Envelope;
}

const ANSWERER_STATUSES = new Set(['complete', 'partial', 'ambiguous_subject', 'not_found', 'not_indexed', 'cannot_determine', 'not_applicable']);
/** A model call that could not reach the local model (Ollama) surfaces as a transport error. */
const MODEL_TRANSPORT_ERROR = /fetch failed|ECONNREFUSED|ECONNRESET|ENOTFOUND|EHOSTUNREACH|socket hang up|connect blocked|Ollama|localhost:11434|127\.0\.0\.1:11434/i;

class InvalidInput extends Error {
    constructor(readonly key: MessageKey, readonly arg?: ArgName) {
        super(key);
    }
}

function present(v: unknown): boolean {
    return v !== undefined && v !== null;
}

function requiredText(args: Record<string, unknown>, names: string[], arg: ArgName): string {
    for (const n of names) {
        if (present(args[n])) {
            return String(args[n]);
        }
    }
    throw new InvalidInput('invalid_missing', arg);
}

function optionalText(v: unknown): string | undefined {
    return present(v) && String(v).trim() !== '' ? String(v) : undefined;
}

function coverageOf(result: AnswererResult): Partial<EnvelopeCoverage> {
    return { indexed_files: result.coverage.indexedFiles, total_files: result.coverage.totalFiles, scope_covered: result.coverage.scopeCovered };
}

function countFor(status: EnvelopeStatus, result: AnswererResult): number {
    return status === 'ambiguous_subject' ? Math.max(result.candidates.length, result.subjects.length) : result.facts.length;
}

function answererMessage(status: EnvelopeStatus, result: AnswererResult): MessageKey {
    return status === 'not_indexed' ? (result.abstention?.kind === 'not_indexed_yet' ? 'not_indexed_no_index' : 'not_indexed_scope') : status as MessageKey;
}

export function createToolHandler(deps: ToolDeps): (name: string, rawArgs: Record<string, unknown> | undefined) => Promise<ToolCallResult> {
    const graphBuiltAt = () => deps.index?.coverage.graphBuiltAt() ?? null;

    async function envelope(tool: ToolName, status: EnvelopeStatus, message: string, data: Record<string, unknown>, opts: {
        computed: boolean; coverage?: Partial<EnvelopeCoverage>; omitted?: Record<string, number>; deprecated?: Envelope['deprecated'];
    }): Promise<Envelope> {
        const snapshot = await readSnapshot(deps.workspaceRoot, deps.repoguideDir, graphBuiltAt());
        const staleFiles = countStaleFiles(deps.workspaceRoot, deps.index?.manifest ?? null, filesNamedIn(data));
        return buildEnvelope({
            tool, serverVersion: deps.serverVersion, status, message, computedWithoutModel: opts.computed, snapshot,
            coverage: opts.coverage ?? { indexed_files: deps.index ? deps.index.coverage.manifestEntries().length : null },
            staleFiles, omitted: opts.omitted, deprecated: opts.deprecated, data
        });
    }

    function reply(env: Envelope, extra: Partial<ToolCallResult> = {}): ToolCallResult {
        return {
            content: [{ type: 'text', text: JSON.stringify(env, null, 2) }],
            ...(env.status === 'invalid_input' || env.status === 'error' ? { isError: true } : {}),
            ...extra,
            envelope: env
        };
    }

    async function notIndexed(tool: ToolName, deprecated?: Envelope['deprecated']): Promise<ToolCallResult> {
        return reply(await envelope(tool, 'not_indexed', messageFor('not_indexed_no_index'), {}, { computed: true, coverage: { indexed_files: 0, scope_covered: false }, deprecated }));
    }

    /** One answerer result in the envelope: status copied, answer text and result as repository data. */
    async function answered(tool: ToolName, route: AnswerRoute, question: string, output: ComputedOutput, deprecated?: Envelope['deprecated']): Promise<ToolCallResult> {
        const { textMatchInTests, ...result } = output.result;
        const status = (tool === 'check_existence' && result.search?.verdict ? result.search.verdict : result.status) as EnvelopeStatus;
        const data: Record<string, unknown> = { question, route, result, answer_text: output.text };
        if (textMatchInTests) {
            data.text_match_in_tests = textMatchInTests;
        }
        return reply(await envelope(tool, status, messageFor(answererMessage(status, output.result), { n: countFor(status, output.result), computed: true }), data, {
            computed: true, coverage: coverageOf(output.result), omitted: output.result.omitted, deprecated
        }));
    }

    function route(questionClass: AnswerRoute['questionClass'], answerer: AnswerRoute['answerer'], result: AnswererResult | null, ruleId: string): AnswerRoute {
        return {
            questionClass, kind: 'answerer', answerer,
            slots: { subjectText: result ? (result.subjects.map(s => s.symbol).join(', ') || result.search?.terms.map(t => t.text).join(', ') || '') : '' },
            classifiedBy: 'rules', ruleId
        };
    }

    async function blank(tool: ToolName, deprecated?: Envelope['deprecated']): Promise<ToolCallResult> {
        return reply(await envelope(tool, 'not_applicable', messageFor('not_applicable', { computed: true }), {}, { computed: true, deprecated }));
    }

    async function relations(tool: ToolName, args: Record<string, unknown>, relation: 'callers' | 'callees'): Promise<ToolCallResult> {
        const deprecated: Envelope['deprecated'] = tool === 'get_dependents' ? { replacement: 'get_callers', removal: DEPRECATION_REMOVAL }
            : tool === 'get_dependencies' ? { replacement: 'get_callees', removal: DEPRECATION_REMOVAL } : undefined;
        const symbol = requiredText(args, ['symbol', 'query'], 'symbol');
        if (present(args.depth) && Number(args.depth) !== 1) {
            throw new InvalidInput('invalid_depth');
        }
        if (!deps.index) {
            return notIndexed(tool, deprecated);
        }
        if (symbol.trim() === '') {
            return blank(tool, deprecated);
        }
        const question = relationsQuestionText({ subject: symbol.trim(), relation, file: optionalText(args.file) });
        const output = await deps.index.dispatcher.computeRelations(question);
        return answered(tool, route('Q2', 'relations', output.result, tool), question, output, deprecated);
    }

    async function handle(name: string, args: Record<string, unknown>): Promise<ToolCallResult> {
        switch (name) {
            case 'find_definition': {
                const symbol = requiredText(args, ['symbol', 'query'], 'symbol');
                if (!deps.index) { return notIndexed(name); }
                if (symbol.trim() === '') { return blank(name); }
                const question = locateQuestionText({ symbol: symbol.trim(), file: optionalText(args.file) });
                const output = await deps.index.dispatcher.computeLocate(question);
                return answered(name, route('Q1', 'locate', output.result, name), question, output);
            }
            case 'get_callers':
            case 'get_dependents':
                return relations(name, args, 'callers');
            case 'get_callees':
            case 'get_dependencies':
                return relations(name, args, 'callees');
            case 'get_value':
            case 'get_impact': {
                const symbol = requiredText(args, ['symbol', 'query'], 'symbol');
                if (!deps.index) { return notIndexed(name); }
                if (symbol.trim() === '') { return blank(name); }
                const narrow = optionalText(name === 'get_value' ? args.scope : args.file);
                if (name === 'get_value') {
                    const question = valueQuestionText({ symbol, scope: narrow });
                    const output = await deps.index.dispatcher.computeValue(question, { symbol, scope: narrow });
                    return answered(name, route('Q3', 'value', output.result, name), question, output);
                }
                const question = impactQuestionText({ symbol, file: narrow });
                const output = await deps.index.dispatcher.computeImpact(question, { symbol, file: narrow });
                return answered(name, route('Q8', 'impact', output.result, name), question, output);
            }
            case 'check_existence': {
                const symbol = present(args.symbol) ? String(args.symbol) : undefined;
                const description = present(args.description) ? String(args.description) : present(args.query) ? String(args.query) : undefined;
                if (symbol === undefined && description === undefined) {
                    throw new InvalidInput('invalid_missing', 'symbol or description');
                }
                if (!deps.index) { return notIndexed(name); }
                if ((symbol ?? '').trim() === '' && (description ?? '').trim() === '') { return blank(name); }
                const question = existenceQuestionText({ symbol, description });
                const output = await deps.index.dispatcher.computeExistence(question);
                return answered(name, route('Q9', 'existence', output.result, name), question, output);
            }
            case 'get_changes': {
                const base = deps.parseBase(optionalText(args.base));
                const includeWorkingTree = args.include_working_tree === undefined ? true : args.include_working_tree !== false && args.include_working_tree !== 'false';
                try {
                    await resolveBase(deps.workspaceRoot, base, (await resolveHead(deps.workspaceRoot)).trim());
                } catch {
                    throw new InvalidInput('invalid_base');
                }
                const briefing = await deps.buildBriefing(deps.workspaceRoot, { base, includeWorkingTree });
                const facts = briefing.groups.reduce((n, g) => n + g.facts.length, 0);
                return reply(await envelope(name, 'ok', messageFor('ok_changes', { n: facts, computed: true }), { briefing }, { computed: true }));
            }
            case 'get_coverage': {
                if (!deps.index) { return notIndexed(name); }
                const entries = deps.index.coverage.manifestEntries();
                const count = (key: 'language' | 'role') => entries.reduce<Record<string, number>>((m, e) => { m[e[key] || 'unknown'] = (m[e[key] || 'unknown'] ?? 0) + 1; return m; }, {});
                const data = {
                    index: { files: entries.length, by_language: count('language'), by_role: count('role') },
                    call_graph: {
                        files: deps.index.coverage.graphFiles(), nodes: deps.index.coverage.graphNodes(), built_at: deps.index.coverage.graphBuiltAt(),
                        test_files_with_functions: deps.index.coverage.graphTestFilesWithFunctions()
                    },
                    not_covered: [
                        'Call graph: Python, JavaScript and TypeScript only; other languages (for example shell scripts) have no call edges.',
                        'Python test files named test_*.py are not indexed, and calls inside JavaScript test callbacks are mostly not in the call graph, so calls made from tests are often missing (get_impact lists name matches in tests separately).',
                        'Git-ignored files, binary files and submodules are not indexed.',
                        'Calls made dynamically, through callbacks or by name in strings are not resolved.',
                        'Files changed after indexing: see `stale` in each result; restart the MCP server after the index is rebuilt.'
                    ]
                };
                return reply(await envelope(name, 'ok', messageFor('ok_coverage', { n: entries.length, computed: true }), data, {
                    computed: true, coverage: { indexed_files: entries.length, total_files: null, scope_covered: entries.length > 0 }
                }));
            }
            case 'check_claims': {
                if (!present(args.claims)) { throw new InvalidInput('invalid_missing', 'claims'); }
                if (!Array.isArray(args.claims) || args.claims.length === 0 || args.claims.length > MAX_CLAIMS_PER_CALL) { throw new InvalidInput('invalid_claims'); }
                if (!deps.index) { return notIndexed(name); }
                const results = await deps.index.dispatcher.computeClaims(args.claims);
                const counts = results.reduce<Partial<Record<Verdict, number>>>((m, r) => { m[r.verdict] = (m[r.verdict] ?? 0) + 1; return m; }, {});
                return reply(await envelope(name, 'ok', messageFor('ok_claims', { n: results.length, computed: true }), { counts, results }, { computed: true }));
            }
            case 'ask_repoguide': {
                const question = requiredText(args, ['question', 'query'], 'question');
                if (!deps.index) { return notIndexed(name); }
                if (question.trim() === '') { throw new InvalidInput('invalid_missing', 'question'); }
                let confidence: unknown = null;
                let answer: string;
                let metadata: any;
                let gateStatus: any;
                try {
                    ({ answer, metadata, gateStatus } = await processAskRepoguideTokens(deps.index.dispatcher.query(question, undefined, async c => { confidence = c; })));
                } catch (error) {
                    const text = error instanceof Error ? error.message : String(error);
                    if (MODEL_TRANSPORT_ERROR.test(text)) {
                        return reply(await envelope(name, 'model_unavailable', messageFor('model_unavailable'), { question, error: text }, { computed: false }));
                    }
                    throw error;
                }
                const citations: any[] = [];
                const cleanAnswer = answer.replace(/___CITE___(.*?)\|(.*?)\|(.*?)\|(.*?)___CITE_END___/g, (_m, file, startLineStr, endLineStr, display) => {
                    const lineStart = parseInt(startLineStr, 10);
                    const lineEnd = parseInt(endLineStr, 10);
                    citations.push({ file, line_start: isNaN(lineStart) ? undefined : lineStart, line_end: isNaN(lineEnd) ? undefined : lineEnd, display });
                    return display;
                });
                for (const ref of metadata?.metadata?.file_references ?? []) {
                    if (!citations.some(c => c.file === ref.file && c.line_start === ref.line_start)) {
                        citations.push(ref);
                    }
                }
                const routeInfo = gateStatus?.route as AnswerRoute | undefined;
                const answerer = gateStatus?.answerer as { status?: string; coverage?: AnswererResult['coverage'] } | undefined;
                const computed = routeInfo?.kind === 'answerer' && !routeInfo.rerouted && !!answerer?.status;
                const status: EnvelopeStatus = computed && ANSWERER_STATUSES.has(answerer?.status ?? '') ? answerer!.status as EnvelopeStatus : 'ok';
                const answererFacts = gateStatus?.answerer?.facts;
                const n = status === 'ambiguous_subject' ? (gateStatus?.answerer?.candidates?.length ?? 0)
                    : typeof answererFacts === 'number' ? answererFacts : Array.isArray(answererFacts) ? answererFacts.length : 0;
                const messageKey: MessageKey = status === 'ok' ? 'ok_model_answer' : status === 'not_indexed' ? 'not_indexed_scope' : status as MessageKey;
                const data = {
                    question, answer_text: cleanAnswer, citations: rankAndCapCitations(citations, cleanAnswer), confidence, gate_status: gateStatus,
                    ...(routeInfo ? { answer_route: { ...routeInfo, answerer_result: gateStatus.answerer } } : {})
                };
                return reply(await envelope(name, status, messageFor(messageKey, { n, computed }), data, {
                    computed,
                    coverage: answerer?.coverage ? { indexed_files: answerer.coverage.indexedFiles, total_files: answerer.coverage.totalFiles, scope_covered: answerer.coverage.scopeCovered } : undefined
                }));
            }
            case 'gather_evidence': {
                const question = requiredText(args, ['question', 'query'], 'question');
                if (!deps.index) { return notIndexed(name); }
                if (question.trim() === '') { throw new InvalidInput('invalid_missing', 'question'); }
                const packet = await deps.index.dispatcher.gatherEvidencePacket(question);
                const markdown = buildGatherEvidenceMarkdown(packet, computeIndexAge(deps.repoguideDir) ?? undefined);
                const codeFound = packet.items.length;
                const factsFound = packet.facts.length;
                const env = await envelope(name, 'ok', messageFor('ok_gather', { n: codeFound + factsFound, computed: true }), { question, markdown }, { computed: true });
                // structuredContent feeds the MCP Apps card (SEP-1865) and is not model context.
                return reply(env, {
                    structuredContent: {
                        repo: path.basename(deps.workspaceRoot) || 'repository', question: env.repository_data.question,
                        codeContextReturned: Math.min(codeFound, GATHER_EVIDENCE_MAX_PER_KIND), codeContextFound: codeFound,
                        factsReturned: Math.min(factsFound, GATHER_EVIDENCE_MAX_PER_KIND), factsFound, sparse: (factsFound + codeFound) < 3
                    },
                    _meta: { ui: { resourceUri: GATHER_EVIDENCE_UI_URI } }
                });
            }
            case 'retrieve_raw_evidence':
            case 'get_facts': {
                const query = requiredText(args, ['query'], 'query');
                if (!deps.index) { return notIndexed(name); }
                if (query.trim() === '') { throw new InvalidInput('invalid_missing', 'query'); }
                const isFacts = name === 'get_facts';
                const seedFiles = Array.isArray(args.seedFiles) ? args.seedFiles.map(String) : [];
                const { items, gaps } = await deps.index.dispatcher.retrieveRawEvidenceWithGaps(query, isFacts ? { forceProviderIds: ['fact_store'] } : { seedFiles });
                const data = { query, relevance: assessEvidenceRelevance(query, items), ...(gaps.length ? { gaps } : {}), [isFacts ? 'facts' : 'items']: trimEvidenceItemsForMcp(items) };
                return reply(await envelope(name, 'ok', messageFor('ok_retrieve', { n: items.length, computed: true }), data, { computed: true }));
            }
            case 'get_last_chat_evidence': {
                const entries = await deps.readChatEvidence(deps.repoguideDir);
                const response = buildLastChatEvidenceResponse(entries, args.limit, computeIndexAge(deps.repoguideDir)) as unknown as Record<string, unknown>;
                const shown = Array.isArray(response.entries) ? response.entries.length : 0;
                return reply(await envelope(name, 'ok', messageFor('ok_last_chat', { n: shown, computed: true }), response, { computed: true }));
            }
            default:
                throw new Error(`Unknown tool: ${name}`);
        }
    }

    return async (name, rawArgs) => {
        const args = (rawArgs && typeof rawArgs === 'object' ? rawArgs : {}) as Record<string, unknown>;
        const tool = name as ToolName;
        try {
            return await handle(name, args);
        } catch (error) {
            if (error instanceof InvalidInput) {
                return reply(await envelope(tool, 'invalid_input', messageFor(error.key, { arg: error.arg }), {}, { computed: true }));
            }
            const text = error instanceof Error ? error.message : String(error);
            deps.log?.(`Error in tool ${name}: ${text}`);
            if (/^Unknown tool: /.test(text)) {
                throw error;
            }
            return reply(await envelope(tool, 'error', messageFor('error'), { error: text }, { computed: true }));
        }
    };
}
