export interface PerformanceProfile {
    inferenceModel: string;
    planningModel: string;
    embeddingModel: string;
    /**
     * Model for background Q&A cache generation (`ComprehensionQAGenerator`). Not a
     * standalone default -- resolves to `planningModel` when unset (see `getProfile()`).
     * The literal value here is never actually consulted at runtime; it exists only to
     * satisfy the interface for the `{...FAST_PROFILE}` non-vscode-host fallback, which
     * itself gets overwritten by the real planningModel-fallback logic in getProfile().
     */
    qaGenerationModel: string;
    tokenBudget: number;
    maxChunks: number;
    timeoutMs: number;
    enableQACache: boolean;
    enableMultiPass: boolean;
    draftMaxTokens: number;
    gapDetectionTimeout: number;
}

export const FAST_PROFILE: PerformanceProfile = {
    inferenceModel: 'qwen2.5-coder:7b',
    planningModel: 'qwen2.5-coder:3b',
    embeddingModel: 'nomic-embed-text',
    qaGenerationModel: 'qwen2.5-coder:3b', // placeholder -- see the interface doc comment
    tokenBudget: 4000,
    maxChunks: 8,
    timeoutMs: 30000,
    enableQACache: false,  // 3b is fast enough, cache not needed
    enableMultiPass: false,
    draftMaxTokens: 0,
    gapDetectionTimeout: 0
};

export const DEEP_PROFILE: PerformanceProfile = {
    inferenceModel: 'qwen2.5-coder:7b',
    planningModel: 'qwen2.5-coder:3b',
    embeddingModel: 'nomic-embed-text',
    qaGenerationModel: 'qwen2.5-coder:3b', // placeholder -- see the interface doc comment
    tokenBudget: 6000,
    maxChunks: 15,
    timeoutMs: 120000,
    enableQACache: true,
    enableMultiPass: true,
    draftMaxTokens: 250,
    gapDetectionTimeout: 4000
};

/**
 * Reads the current performance profile from user settings.
 * Uses dynamic require for vscode to stay compatible with
 * plain-Node test runners where vscode is unavailable.
 */
/**
 * Environment overrides, so a headless run (MCP server, evaluation harness) can select
 * models without a settings UI. Same pattern as REPOGUIDE_RERANKER and
 * REPOGUIDE_DETERMINISTIC; this is what lets one eval arm differ from another by exactly
 * one model.
 */
function envOverride(name: string): string | undefined {
    const value = process.env[name];
    return value && value.trim() !== '' ? value.trim() : undefined;
}

export function getProfile(): PerformanceProfile {
    const base = (() => {
        try {
            // Dynamic require so module loads without vscode in unit tests
            const vscode = require('vscode') as typeof import('vscode');
            const config = vscode.workspace.getConfiguration('repoguide');
            const mode = config.get<string>('performanceMode', 'fast');
            const profile = mode === 'deep' ? DEEP_PROFILE : FAST_PROFILE;
            // `repoguide.inferenceModel` and `repoguide.embeddingModel` have been declared
            // in package.json all along, but getProfile() previously returned the hardcoded
            // profile values and never read them -- embeddingModel in particular was read
            // nowhere in the codebase, so changing it did nothing. Honouring them here is
            // what makes an alternate generator or embedder selectable at all.
            //
            // `planningModel` got the same treatment (docs/engineering-log/
            // ALL_8_ISSUES_EVIDENCE_2026-09-06.md #6): declared in package.json but never
            // read here, so the 3B classification/routing model had no override path at all.
            // No hidden coupling to the literal "qwen2.5-coder:3b" string was found anywhere
            // it's consumed (intentClassifier.ts, strategyRouter.ts, synonymNormalizer.ts,
            // qaGenerator.ts) -- every site passes it through as an opaque model name.
            //
            // `qaGenerationModel` (docs/engineering-log/ALL_8_ISSUES_EVIDENCE_2026-09-06.md
            // #7, ISSUES_1_3_7_INVESTIGATION_2026-09-06.md): declared in package.json with a
            // hardcoded "qwen2.5-coder:7b" default that was never read either --
            // `ComprehensionQAGenerator` used `profile.inferenceModel` directly instead, by
            // coincidence matching that default. Measured live: routing its background
            // generation traffic through the GPU-resident inferenceModel added ~15.6s to a
            // concurrent interactive query; the CPU-only planningModel added ~0.4s for
            // substantively equivalent output quality (n=3 real symbols). So unlike the other
            // three settings, an EXPLICIT `config.get` of `qaGenerationModel` deliberately has
            // no profile-literal fallback here -- when unset, it defers to the fully-resolved
            // `planningModel` below (computed after env overrides), not a separate hardcoded
            // string, so the two never drift out of sync.
            return {
                ...profile,
                inferenceModel: config.get<string>('inferenceModel')?.trim() || profile.inferenceModel,
                planningModel: config.get<string>('planningModel')?.trim() || profile.planningModel,
                embeddingModel: config.get<string>('embeddingModel')?.trim() || profile.embeddingModel,
                qaGenerationModel: config.get<string>('qaGenerationModel')?.trim() || ''
            };
        } catch {
            // Fallback for unit tests and any non-vscode host
            return { ...FAST_PROFILE, qaGenerationModel: '' };
        }
    })();

    const resolvedPlanningModel = envOverride('REPOGUIDE_PLANNING_MODEL') ?? base.planningModel;

    return {
        ...base,
        inferenceModel: envOverride('REPOGUIDE_INFERENCE_MODEL') ?? base.inferenceModel,
        planningModel: resolvedPlanningModel,
        embeddingModel: envOverride('REPOGUIDE_EMBEDDING_MODEL') ?? base.embeddingModel,
        // Falls back to the fully-resolved planningModel (config + env), not a hardcoded
        // string and not inferenceModel -- see the comment above.
        qaGenerationModel: envOverride('REPOGUIDE_QA_GENERATION_MODEL') ?? (base.qaGenerationModel || resolvedPlanningModel)
    };
}
