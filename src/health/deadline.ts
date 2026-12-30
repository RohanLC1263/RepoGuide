/**
 * Rejects when `work` has not settled after `ms`, whatever `work` does with an AbortSignal.
 *
 * T-029: an extension host started paused by a debugger (F5) can have a `fetch` that never settles
 * and ignores its AbortSignal (measured on VS Code 1.151.1, also with an unrelated extension), so
 * an abort timer alone does not bound a request made during activation.
 */
export function withDeadline<T>(work: Promise<T>, ms: number, what: string): Promise<T> {
    let timer: NodeJS.Timeout | undefined;
    const deadline = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${what}: no answer within ${ms} ms`)), ms);
    });
    return Promise.race([work, deadline]).finally(() => clearTimeout(timer));
}
