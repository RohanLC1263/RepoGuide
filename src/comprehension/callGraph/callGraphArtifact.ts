import * as path from 'path';

/**
 * Where CallGraphBuilderV2 persists its FunctionCallGraph. The single source of truth for that
 * location: the builder writes and loads through it, and anything else that reads the call graph
 * (the eval flow scorer) must too.
 *
 * It lives at the .repoguide ROOT, not under understanding/, and is named `call_graph_v1.json`,
 * although the builder class is "V2". Ledger #27 was exactly this mismatch: the eval's flow
 * inspector read `understanding/call_graph_v2.json` -- an artifact only a since-deleted builder
 * ever produced -- so flow scoring found no call graph on every repo but one stale checkout.
 * Deliberately not relocated: every existing index already has the file here, and
 * CallGraphBuilderV2.load() reads it from here.
 */
export const CALL_GRAPH_FILE_NAME = 'call_graph_v1.json';

export function getCallGraphFilePath(repoguideDir: string): string {
    return path.join(repoguideDir, CALL_GRAPH_FILE_NAME);
}
