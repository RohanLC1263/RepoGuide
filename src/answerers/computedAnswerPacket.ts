import { EvidenceItem, EvidencePacket, SemanticCategory } from '../query/evidencePacket';
import { ExecutionPlan } from '../query/executionPlanner';
import { AnswererResult } from './answererTypes';

/** Item type of an answerer result inside an evidence packet (ADR-001; freeze amendment draft, change 1). */
export const COMPUTED_ANSWER_ITEM_TYPE = 'computed_answer';

/**
 * The evidence packet for a computed answer: one `computed_answer` item holding the rendered
 * answer, anchored at the subject's definition, so the packet stays the only input to the gate.
 */
export function computedAnswerPacket(question: string, executionPlan: ExecutionPlan, result: AnswererResult, text: string): EvidencePacket {
    const anchor = result.subject ?? result.subjects[0] ?? null;
    const item: EvidenceItem = {
        id: `computed_${result.answerer}`,
        file: anchor?.file ?? '',
        startLine: anchor?.line ?? 1,
        endLine: anchor?.line ?? 1,
        role: 'implementation',
        type: COMPUTED_ANSWER_ITEM_TYPE,
        symbol: anchor?.symbol,
        content: text,
        retrieval_signal: COMPUTED_ANSWER_ITEM_TYPE,
        semanticCategory: SemanticCategory.DEPENDENCY,
        score: 1,
        confidence: 1,
        extractionMethod: 'program_graph'
    };
    return {
        query: question,
        plan: executionPlan.evidencePlan,
        items: [item],
        facts: [],
        coverage: [COMPUTED_ANSWER_ITEM_TYPE],
        // No gaps: a partial or ambiguous computed answer already says so in its own opening and
        // coverage line. A gap here makes gate check 2 prepend "The evidence does not determine the
        // full answer…" ahead of the label (measured in the T-021 first run: 5 of 28 answers).
        gaps: [],
        diagnostics: [`answerer ${result.answerer}: ${result.status}, ${result.facts.length} facts, ${result.unresolved.length} unresolved sites`],
        coverageScore: 1,
        matchedEvidenceTypes: [COMPUTED_ANSWER_ITEM_TYPE]
    };
}
