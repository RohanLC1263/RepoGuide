// Activation-time readiness gating (ledger #19). Kept dependency-free -- no `vscode` import --
// so the decision extension.ts acts on is directly testable under plain node:test, the same
// split ollamaUrlSafety.ts uses for startupCheck.ts's endpoint warning.

/**
 * What startupCheck() concluded, from the checks it already runs -- nothing new is probed:
 * - `ollama-down`: the Ollama endpoint could not be reached, or answered with a non-OK status.
 * - `models-missing`: Ollama answered, but the embedding and/or inference model is not pulled.
 * - `ready`: neither of the above.
 */
export type StartupVerdict = 'ready' | 'ollama-down' | 'models-missing';

export type StartupIndexAction = 'rebuild' | 'load-existing' | 'skip-setup-needed';

/**
 * Whether activation should build the index, load the existing one, or hold off.
 *
 * T-019: a needed rebuild runs on any verdict unless `repoguide.embeddings` is `on`. Without a
 * model the index is built model-free (every deterministic part plus chunk keyword search) and
 * the embeddings are added later. Only `on` -- "embeddings are required" -- still holds the
 * rebuild off until the model answers, which is the pre-T-019 behaviour. A VALID existing index
 * loads regardless of the verdict: reading what is already on disk needs no model.
 */
export function decideStartupIndexAction(input: {
    verdict: StartupVerdict;
    indexValid: boolean;
    rebuildSymbols: boolean;
    /** `repoguide.embeddings`; omitted means `auto`. */
    embeddingSetting?: 'auto' | 'on' | 'off';
}): StartupIndexAction {
    const needsRebuild = !input.indexValid || input.rebuildSymbols;
    if (!needsRebuild) {
        return 'load-existing';
    }
    if (input.verdict === 'ready' || input.embeddingSetting !== 'on') {
        return 'rebuild';
    }
    return 'skip-setup-needed';
}

/**
 * The line shown in chat (and logged) while indexing is held off. startupCheck() has already
 * shown the actionable popup (`ollama serve` / `ollama pull ...`); this tells a user who asks a
 * question anyway why nothing is indexed and how to continue once fixed.
 */
export function describeSetupNeeded(verdict: Exclude<StartupVerdict, 'ready'>): string {
    const cause = verdict === 'ollama-down'
        ? 'Ollama is not reachable'
        : 'a required Ollama model is not installed';
    return `RepoGuide has not indexed this workspace because ${cause}. Fix that (see the RepoGuide notification), then run "RepoGuide: Rebuild Index".`;
}
