import * as vscode from 'vscode';
import * as cp from 'child_process';
import { getProfile } from '../config/performanceConfig';
import { Logger } from '../context/repositoryContext';
import { resolveOllamaUrlDetailed, vscodeConfigReader } from './ollamaUrlSafety';
import { StartupVerdict } from './startupGate';
import { withDeadline } from './deadline';

const OLLAMA_CHECK_TIMEOUT_MS = 3000;

/**
 * Performs startup health checks:
 * 1. Ollama connectivity
 * 2. Required models (embedding + inference)
 * 3. GPU VRAM availability (optional, silent on CPU-only)
 * 4. Non-local repoguide.ollamaUrl warning (once per activation -- this
 *    function itself only runs once per extension activation/VS Code
 *    session, so no separate "already shown" state is needed).
 *
 * Returns a verdict from checks 1-2 (ledger #19) so activation can hold off auto-indexing
 * instead of proceeding unconditionally; every warning it showed before is still shown. The
 * endpoint warning (4) and VRAM check (3) do not affect the verdict: a trusted remote endpoint
 * is a legitimate setup, and low VRAM slows inference without making indexing fail.
 */
export async function startupCheck(context: vscode.ExtensionContext, logger: Logger): Promise<StartupVerdict> {
    let verdict: StartupVerdict = 'ready';
    const config = vscode.workspace.getConfiguration('repoguide');
    // Resolved, not raw: the warning must describe the endpoint that will ACTUALLY be
    // contacted. Warning about a raw value the resolver then refuses to use would train
    // users to ignore it, and staying silent when a remote URL is blocked would hide a
    // setting quietly not taking effect.
    const resolution = resolveOllamaUrlDetailed(vscodeConfigReader(config));
    // T-019: only `on` makes the embedding model a requirement; `auto`/`off` index without it.
    const embeddingsRequired = config.get<string>('embeddings', 'auto') === 'on';
    const ollamaUrl = resolution.url;

    const profile = getProfile();
    const embeddingModel = profile.embeddingModel;
    const inferenceModel = profile.inferenceModel;

    // -- 0. Non-local ollamaUrl warning (checked independent of live
    // connectivity below -- the risk is about where data WILL go once
    // indexing/queries run, not whether the endpoint happens to be up now) --
    if (resolution.outcome === 'remote-allowed') {
        vscode.window.showWarningMessage(
            `RepoGuide: repoguide.ollamaUrl is set to a non-local endpoint (${ollamaUrl}) and repoguide.allowRemoteOllama is on. Indexed repository content -- including file text, code chunks, and structural data such as .env key names -- will be sent to this endpoint for embedding and inference. Only point this at an endpoint you trust.`
        );
    } else if (resolution.outcome === 'remote-blocked') {
        // Not a silent fallback: the user asked for something that did not happen.
        vscode.window.showWarningMessage(
            `RepoGuide: repoguide.ollamaUrl points at a non-local endpoint (${resolution.requested}), which was IGNORED -- RepoGuide is using ${ollamaUrl} instead and nothing was sent off this machine. Set repoguide.allowRemoteOllama to true in User settings if you genuinely intend to use a remote Ollama.`
        );
    }

    // -- 1. Ollama connectivity --
    try {
        // Activation waits for this, so it is bounded without relying on the request honouring an abort.
        const response = await withDeadline(fetch(ollamaUrl), OLLAMA_CHECK_TIMEOUT_MS, 'Ollama');

        if (response.ok) {
            vscode.window.showInformationMessage('RepoGuide: Ollama is running.');

            // -- 2. Model availability --
            try {
                const tagsData = await withDeadline(
                    fetch(`${ollamaUrl}/api/tags`).then(res => res.json() as Promise<{ models: Array<{ name: string }> }>),
                    OLLAMA_CHECK_TIMEOUT_MS,
                    'Ollama model list'
                );
                const modelNames = tagsData.models.map(m => m.name);

                let okEmbed = false;
                let okInfer = false;
                for (const name of modelNames) {
                    if (name.includes(embeddingModel)) {
                        okEmbed = true;
                    }
                    if (name.includes(inferenceModel)) {
                        okInfer = true;
                    }
                }

                if (!okEmbed || !okInfer) {
                    verdict = 'models-missing';
                }
                if (!okEmbed) {
                    vscode.window.showWarningMessage(
                        `RepoGuide: Embedding model "${embeddingModel}" not found. Run: ollama pull ${embeddingModel}`,
                        'Copy Command'
                    ).then(action => {
                        if (action === 'Copy Command') {
                            vscode.env.clipboard.writeText(`ollama pull ${embeddingModel}`);
                        }
                    });
                }
                if (!okInfer) {
                    vscode.window.showWarningMessage(
                        `RepoGuide: Inference model "${inferenceModel}" not found. Run: ollama pull ${inferenceModel}`,
                        'Copy Command'
                    ).then(action => {
                        if (action === 'Copy Command') {
                            vscode.env.clipboard.writeText(`ollama pull ${inferenceModel}`);
                        }
                    });
                }
            } catch (e) {
                // Verdict stays 'ready': the model list could not be READ, which is not evidence
                // a model is missing, and this path never warned the user. Holding indexing on it
                // would silently block a setup that may be fine; if embedding really cannot work,
                // the rebuild's zero-chunk guard refuses to commit an empty index.
                logger.warn(`Failed to query Ollama model tags: ${e}`);
            }

        } else {
            verdict = 'ollama-down';
            if (embeddingsRequired) {
                vscode.window.showWarningMessage(
                    'RepoGuide: Ollama responded but may not be healthy. Start it with: ollama serve'
                );
            } else {
                logger.info(`Ollama answered ${response.status}; indexing runs without a model (repoguide.embeddings is not "on").`);
            }
        }
    } catch (error) {
        verdict = 'ollama-down';
        if (embeddingsRequired) {
            vscode.window.showWarningMessage(
                'RepoGuide: Cannot connect to Ollama. Make sure it is running: ollama serve',
                'Copy Command'
            ).then(action => {
                if (action === 'Copy Command') {
                    vscode.env.clipboard.writeText('ollama serve');
                }
            });
        } else {
            // T-019: without Ollama the index is built model-free; extension.ts tells the user
            // once, plainly, instead of a warning on every activation.
            logger.info('Ollama is not reachable; indexing runs without a model (repoguide.embeddings is not "on").');
        }
    }

    // -- 3. VRAM check (best-effort, silent on CPU-only / macOS) --
    cp.exec('nvidia-smi --query-gpu=memory.free --format=csv,noheader,nounits', (err, stdout) => {
        if (!err && stdout) {
            try {
                const freeMB = parseInt(stdout.trim().split('\n')[0], 10);
                if (!isNaN(freeMB) && freeMB < 5000) {
                    vscode.window.showWarningMessage(
                        `RepoGuide: Low GPU memory detected (${freeMB} MB free). Close other GPU-heavy apps for best performance.`
                    );
                }
            } catch (e) {
                // Silently ignore parse errors
            }
        }
        // If nvidia-smi is not available, we silently skip
    });

    return verdict;
}
