import { AnswerRoute } from './answererTypes';
import { CallEdgeGraph, isCallGraphQuestion, resolveSubjects } from './relations/callEdgeFacts';

/**
 * Question classification into an answer route (ADR-001 section 2, T-021): rules only, no model.
 *
 * Built so far: Q2 relations, detected by `isCallGraphQuestion` (measured not to fire on the
 * control-flow, branch and numeric questions of the development benchmark). Every other
 * question returns undefined and keeps today's open path; Q1, Q3, Q4, Q8 and Q9 come in later
 * tasks.
 */
export function classifyAnswerRoute(question: string, graph?: CallEdgeGraph & { isLoaded?(): boolean }): AnswerRoute | undefined {
    if (!isCallGraphQuestion(question)) {
        return undefined;
    }
    // Slots come from the index, never from raw question words (ADR-001 section 2.2).
    const subjects = graph && graph.isLoaded?.() !== false ? resolveSubjects(question, graph).subjects.map(s => s.label) : [];
    return {
        questionClass: 'Q2',
        kind: 'answerer',
        answerer: 'relations',
        slots: { subjectText: subjects.join(', ') },
        classifiedBy: 'rules',
        ruleId: 'isCallGraphQuestion'
    };
}
