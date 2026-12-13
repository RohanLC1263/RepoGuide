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
 *
 * Every other question returns undefined and keeps today's open path; Q3, Q4 and Q8 come in later tasks.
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
    return undefined;
}
