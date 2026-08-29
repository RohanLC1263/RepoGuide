import { EvalRunResult, EvalQuestionResult, GoldenQuestionSet } from './types';

/**
 * One RAGAS evaluation sample. The four `question`/`answer`/`contexts`/`ground_truth` fields
 * are RAGAS's own schema; `id` and `type` are extra, carried so `scripts/ragas_score.py` can
 * produce the per-question-type breakdown and so a low score can be traced straight back to
 * the full `EvalQuestionResult` (answer, telemetry, gate outcome) rather than only the four
 * fields RAGAS saw.
 *
 * See docs/ACCURACY_EVALUATION_METHODOLOGY.md for what each metric does with these.
 */
export interface RagasSample {
    id: string;
    type: string;
    question: string;
    answer: string;
    contexts: string[];
    ground_truth: string;
}

export interface RagasExportDiagnostics {
    total: number;
    /** Questions whose run produced no evidence-text capture at all (the harness fallback). */
    missingContexts: string[];
    /** Questions that ran retrieval but genuinely retrieved nothing. */
    emptyContexts: string[];
    /** Questions present in the golden set but absent from the run report. */
    missingFromRun: string[];
    /** Questions in the run report that the golden set does not contain. */
    unexpectedInRun: string[];
}

/**
 * Renders one retrieved item as a single RAGAS context string.
 *
 * The file path and line range are prepended deliberately. RAGAS's Context Precision asks a
 * judge "was this context relevant to the question", and for a code repository the location
 * is a material part of that judgement -- a `location`-type question ("where is X defined")
 * is answered by the path as much as by the body. Stripping it to bare source text would
 * systematically understate precision on exactly the question type the harness has most of.
 */
export function formatContext(file: string, startLine: number, endLine: number, text: string): string {
    const span = Number.isFinite(startLine) && Number.isFinite(endLine) && endLine >= startLine
        ? `${file}:${startLine}-${endLine}`
        : file;
    return `${span}\n${text}`;
}

/**
 * Extracts the RAGAS `contexts` list for one question.
 *
 * Returns one string per retrieved item, never a single joined blob: RAGAS scores contexts
 * individually, so collapsing them would make Context Precision meaningless (it would see a
 * single always-partially-relevant context instead of N judgeable ones).
 */
export function contextsForResult(result: EvalQuestionResult): string[] {
    const captured = result.capturedContext?.retrievedContexts;
    if (!captured) {
        return [];
    }
    return captured
        .filter(c => typeof c.text === 'string' && c.text.trim().length > 0)
        .map(c => formatContext(c.file, c.startLine, c.endLine, c.text));
}

/**
 * Converts a completed harness run into RAGAS samples.
 *
 * `goldenSet` is optional and is used only to cross-check that the run corresponds to the
 * question set the caller thinks it does, and to report drift in the diagnostics. The sample
 * fields all come from the run itself, because `EvalQuestionResult` already carries the
 * golden `question` and `expectedAnswer` copied in at run time -- taking them from the run
 * guarantees the exported ground truth is the one the answer was actually produced against,
 * not a golden file that may have been edited since.
 */
export function buildRagasExport(
    run: EvalRunResult,
    goldenSet?: GoldenQuestionSet
): { samples: RagasSample[]; diagnostics: RagasExportDiagnostics } {
    const samples: RagasSample[] = [];
    const missingContexts: string[] = [];
    const emptyContexts: string[] = [];

    for (const result of run.results) {
        const contexts = contextsForResult(result);
        if (result.capturedContext?.retrievedContexts === undefined) {
            missingContexts.push(result.id);
        } else if (contexts.length === 0) {
            emptyContexts.push(result.id);
        }

        samples.push({
            id: result.id,
            type: result.type,
            question: result.question,
            answer: result.answer,
            contexts,
            ground_truth: result.expectedAnswer
        });
    }

    const runIds = new Set(run.results.map(r => r.id));
    const goldenIds = goldenSet ? goldenSet.questions.map(q => q.id) : [];
    const missingFromRun = goldenIds.filter(id => !runIds.has(id));
    const unexpectedInRun = goldenSet
        ? run.results.map(r => r.id).filter(id => !goldenIds.includes(id))
        : [];

    return {
        samples,
        diagnostics: {
            total: samples.length,
            missingContexts,
            emptyContexts,
            missingFromRun,
            unexpectedInRun
        }
    };
}

/** Serializes samples as JSONL -- one self-contained JSON object per line, as ragas_score.py reads. */
export function toJsonl(samples: RagasSample[]): string {
    return samples.map(s => JSON.stringify(s)).join('\n') + (samples.length ? '\n' : '');
}
