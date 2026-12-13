import { AnswerRoute } from './answererTypes';
import { CallEdgeGraph, isCallGraphQuestion, resolveSubjects } from './relations/callEdgeFacts';
import { workspaceNameWords } from './shared/questionWords';

/**
 * Question classification into an answer route (ADR-001 section 2): rules only, no model.
 *
 * Built so far, in this order:
 * - Q2 relations (T-021): `isCallGraphQuestion` (measured not to fire on the control-flow, branch
 *   and numeric questions of the development benchmark).
 * - Q9 existence and Q1 locate (T-022): the fixed patterns pre-registered in
 *   `eval_data/benchmark_fr/locate_existence_T022_prereg.md` section 1.1.
 * - Q8 impact and Q3 value (T-024): the patterns pre-registered in
 *   `eval_data/benchmark_fr/value_impact_T024_prereg.md` section 1.1. A question opening with "If"
 *   is never Q3, and is Q8 only as "If I change X, what …".
 *
 * Every other question returns undefined and keeps today's open path; Q4 comes in a later task.
 */

const EXISTENCE_PATTERNS: RegExp[] = [
    /\b(?:is|are)\s+there\s+(?:any|an?|some)\b/i,
    /\banywhere\b/i,
    /\bat\s+all\b/i,
    /\b(?:do|does)\s+(?:we|it|anything|anyone)\s+ever\b/i,
    /\bever\s+(?:used|called|referenced|imported)\b/i
];
const DOES_THE_CODE = /^\s*(?:does|do|can)\s+(?:the\s+)?(?:code(?:base)?|project|repo(?:sitory)?|this\s+(?:code|codebase|project|repo(?:sitory)?))\b/i;
const DOES_FIRST_WORD = /^\s*(?:does|do|can)\s+([A-Za-z0-9_.-]+)/i;

const LOCATE_PATTERNS: RegExp[] = [
    /^\s*where\s+(?:is|are|does|do|did|can|should)\b/i,
    /\b(?:which|what)\s+file\b/i,
    /\bin\s+which\s+file\b/i,
    /\b(?:find|show|locate)\s+(?:me\s+)?(?:the\s+)?(?:definition|declaration|implementation)\b/i
];

const IMPACT_PATTERNS: RegExp[] = [
    /\bwhat\s+(?:is|are|would\s+be|could\s+be|will\s+be|might\s+be|gets?)\s+(?:directly\s+)?(?:affected|impacted|broken)\b/i,
    /\bwhat\s+(?:breaks|(?:would|could|might|will)\s+break|depends\s+on)\b/i,
    /\b(?:impact|blast\s+radius|effect)\s+of\s+(?:changing|modifying|renaming|removing|deleting)\b/i
];
const IF_I_CHANGE = /^\s*if\s+i\s+(?:change|modify|rename|remove|delete)\b[^?]*,\s*what\b/i;
const OPENS_WITH_IF = /^\s*if\b/i;

const VALUE_PATTERNS: RegExp[] = [
    /\bwhat(?:\s+is|'s)\s+(?:the\s+)?default\s+(?:value\s+)?(?:of|for)\b/i,
    /\bwhat(?:\s+is|'s)\s+the\s+default\s+\S/i,
    /\bwhat(?:\s+is|'s)\s+the\s+value\s+of\b/i,
    /\bwhat(?:\s+is|'s)\s+\S+(?:\s+\S+){0,3}?\s+set\s+to\b/i,
    /\bwhat\s+does\s+\S+(?:\s+\S+){0,3}?\s+(?:equal|default\s+to|fall\s+back\s+to)\b/i,
    /\bwhat\s+value\s+does\b/i,
    /\b(?:how\s+(?:much|many|long|big|large)|what)\b[^?]*\bby\s+default\s*\??\s*$/i
];

/** Q8: "what is affected / breaks / depends on …", "impact of changing …", "If I change X, what …". */
export function isImpactQuestion(question: string): boolean {
    if (OPENS_WITH_IF.test(question)) {
        return IF_I_CHANGE.test(question);
    }
    return IMPACT_PATTERNS.some(re => re.test(question));
}

/** Q3: "what is the default / value of …", "what is X set to", "what does X fall back to", "… by default?". */
export function isValueQuestion(question: string): boolean {
    return !OPENS_WITH_IF.test(question) && VALUE_PATTERNS.some(re => re.test(question));
}

/** Q9: "is there any …", "… anywhere", "… at all", "does the code / <workspace name> …". */
export function isExistenceQuestion(question: string, workspaceRoot?: string): boolean {
    if (EXISTENCE_PATTERNS.some(re => re.test(question)) || DOES_THE_CODE.test(question)) {
        return true;
    }
    const first = DOES_FIRST_WORD.exec(question)?.[1]?.toLowerCase();
    return first !== undefined && workspaceNameWords(workspaceRoot).has(first);
}

/** Q1: "where is/are/does …", "which file …", "find the definition of …". */
export function isLocateQuestion(question: string): boolean {
    return LOCATE_PATTERNS.some(re => re.test(question));
}

export interface ClassifyOptions {
    /** Its folder name gives the words that name the project ("Does tinydb …"). */
    workspaceRoot?: string;
}

export function classifyAnswerRoute(question: string, graph?: CallEdgeGraph & { isLoaded?(): boolean }, options: ClassifyOptions = {}): AnswerRoute | undefined {
    if (isCallGraphQuestion(question)) {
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
    // The answerer fills `subjectText` from the index when it runs (the dispatcher sets it).
    if (isExistenceQuestion(question, options.workspaceRoot)) {
        return { questionClass: 'Q9', kind: 'answerer', answerer: 'existence', slots: { subjectText: '' }, classifiedBy: 'rules', ruleId: 'isExistenceQuestion' };
    }
    if (isLocateQuestion(question)) {
        return { questionClass: 'Q1', kind: 'answerer', answerer: 'locate', slots: { subjectText: '' }, classifiedBy: 'rules', ruleId: 'isLocateQuestion' };
    }
    if (isImpactQuestion(question)) {
        return { questionClass: 'Q8', kind: 'answerer', answerer: 'impact', slots: { subjectText: '' }, classifiedBy: 'rules', ruleId: 'isImpactQuestion' };
    }
    if (isValueQuestion(question)) {
        return { questionClass: 'Q3', kind: 'answerer', answerer: 'value', slots: { subjectText: '' }, classifiedBy: 'rules', ruleId: 'isValueQuestion' };
    }
    return undefined;
}
