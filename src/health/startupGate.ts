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
 * A needed rebuild is skipped on any non-ready verdict: every chunk needs the embedding model, so
 * rebuilding against a down Ollama or a missing model can only fail -- and before the zero-chunk
 * guard (lanceStore.commitRebuild) it could commit an empty index reported as success. A VALID
 * existing index still loads regardless of the verdict: reading what is already on disk needs no
 * model, and refusing it would take working symbol/structure answers away for nothing.
 */
export function decideStartupIndexAction(input: {
    verdict: StartupVerdict;
    indexValid: boolean;
    rebuildSymbols: boolean;
}): StartupIndexAction {
    const needsRebuild = !input.indexValid || input.rebuildSymbols;
    if (!needsRebuild) {
        return 'load-existing';
    }
    return input.verdict === 'ready' ? 'rebuild' : 'skip-setup-needed';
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
