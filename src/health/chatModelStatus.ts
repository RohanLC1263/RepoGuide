import { withDeadline } from './deadline';

/** What the chat view says when written answers are not available, and what to do about it. */
export interface ChatModelNotice {
    title: string;
    detail: string;
    steps: string[];
}

export type ChatModelState =
    | { state: 'ready' }
    | { state: 'ollama-down' }
    | { state: 'no-answer' }
    | { state: 'models-missing'; missing: string[] };

const CHECK_TIMEOUT_MS = 3000;

/** Asks Ollama for its model list. Uses `fetch`, like the chat path, so both see the same failures. */
export async function checkChatModels(ollamaUrl: string, models: string[], timeoutMs = CHECK_TIMEOUT_MS): Promise<ChatModelState> {
    let timedOut = false;
    try {
        const request = (async () => {
            const response = await fetch(`${ollamaUrl}/api/tags`);
            if (!response.ok) {
                throw new Error(`HTTP ${response.status}`);
            }
            return (await response.json()) as { models?: Array<{ name: string }> };
        })();
        const body = await withDeadline(request, timeoutMs, 'Ollama').catch(e => {
            timedOut = e instanceof Error && e.message.includes('no answer within');
            throw e;
        });
        const installed = (body.models ?? []).map(m => m.name);
        const missing = [...new Set(models)].filter(m => !installed.some(name => name === m || name === `${m}:latest`));
        return missing.length > 0 ? { state: 'models-missing', missing } : { state: 'ready' };
    } catch {
        return { state: timedOut ? 'no-answer' : 'ollama-down' };
    }
}

const WITHOUT_A_MODEL = 'Questions such as "where is X defined" or "who calls X" still work without it.';

/** Null when the chat has what it needs. */
export function describeChatModelState(status: ChatModelState, models: string[]): ChatModelNotice | null {
    const pulls = (names: string[]) => [...new Set(names)].map(m => `ollama pull ${m}`);
    switch (status.state) {
        case 'ready':
            return null;
        case 'models-missing':
            return {
                title: 'Written answers need a model that is not installed',
                detail: WITHOUT_A_MODEL,
                steps: pulls(status.missing)
            };
        case 'ollama-down':
            return {
                title: 'Written answers need Ollama, which is not running',
                detail: `${WITHOUT_A_MODEL} Install Ollama from ollama.com if you do not have it, then run:`,
                steps: ['ollama serve', ...pulls(models)]
            };
        case 'no-answer':
            return {
                title: 'Ollama did not answer in time',
                detail: `${WITHOUT_A_MODEL} If this window was started with F5, close it and use Ctrl+F5 (run without debugging): the debugger can block requests. Otherwise check that Ollama responds:`,
                steps: ['ollama list']
            };
    }
}
