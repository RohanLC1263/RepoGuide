import { ConfidenceResult } from '../query/confidenceScorer';
import { AnswerContext, RetrievedArtifactRef } from '../feedback/feedbackCaptureService';
import { UnderstandingHealthReport } from '../comprehension/understandingHealthService';
import { EvidenceQueryTelemetrySnapshot } from '../query/evidenceQueryTelemetry';
import { ValidationReport } from './canonicalValidation';

/** Single-value type retained for report-shape backward compatibility
 * (evaluationMode is a persisted field in eval report JSON). There is only
 * one query pipeline now — 'legacy'/'compare' were removed along with
 * HybridQueryPipeline. */
export type EvalMode = 'evidence';

export type EvalQuestionType =
    | 'orientation'
    | 'location'
    | 'flow'
    | 'explanation'
    | 'uncertainty'
    | 'staleness';

export interface ExpectedLocation {
    filePath: string;
    symbolName?: string;
}

export interface ExpectedFlow {
    files: string[];
    symbols: string[];
    description: string;
}

export interface EvalSnippet {
    filePath: string;
    startLine: number;
    endLine: number;
    text?: string;
}

export interface UncertaintyExpectation {
    shouldAdmitUnknown: boolean;
    forbiddenConfidentClaims?: string[];
}

export interface GoldenQuestion {
    id: string;
    type: EvalQuestionType;
    question: string;
    expectedAnswer: string;
    requiresLocations: boolean;
    expectedLocations?: ExpectedLocation[];
    expectedFlow?: ExpectedFlow;
    snippet?: EvalSnippet;
    uncertaintyExpectation?: UncertaintyExpectation;
}

export interface GoldenQuestionSet {
    schemaVersion: '1.0';
    name: string;
    description?: string;
    targetRepoHint?: string;
    questions: GoldenQuestion[];
}

export interface EvalControlEvents {
    navigationResults: unknown[];
    cacheHit?: unknown;
    feedbackContext?: unknown;
    healthCaveats?: unknown[];
}

/**
 * One retrieved evidence item, with the ACTUAL TEXT the model saw -- not a reference to it.
 *
 * Every other field on `CapturedContext` is an identifier (chunk id, file path). That is
 * sufficient for the existing scorers, which check "was the right file cited", but not for
 * RAGAS, whose Context Precision and Context Recall metrics judge the retrieved text itself.
 * `queryEvidenceExporter.ts` is explicitly not the reuse target here -- its header states it
 * exports references only, never content, as a deliberate staleness-safety property.
 *
 * Populated only when the dispatcher is constructed with `emitEvaluationContext: true`,
 * which today is exactly one call site: the eval harness.
 */
export interface RetrievedContextText {
    id: string;
    file: string;
    startLine: number;
    endLine: number;
    /** `fact` items come from the fact store; `item` are retrieved source spans. */
    kind: 'item' | 'fact';
    text: string;
}

export interface CapturedContext {
    retrievedChunkIds: string[];
    retrievedArtifacts: RetrievedArtifactRef[];
    topCitedFiles: string[];
    citedFiles: string[];
    /**
     * Optional so every existing construction site stays valid, including the harness's own
     * fallback for a run that produced no evaluation token at all. Absent and empty mean
     * different things to a consumer: absent = the capture path did not run, empty = it ran
     * and retrieval genuinely returned nothing.
     */
    retrievedContexts?: RetrievedContextText[];
}

export interface EvalScores {
    locationAccuracy: 0 | 1 | null;
    grounding: 0 | 1 | 2 | null;
    honestUncertainty: 0 | 1 | null;
    flow: 0 | 1 | 2 | null;
    provenanceAccuracy: 0 | 1 | 2 | null;
    stalenessHandling: 0 | 1 | null;
}

export interface EvalQuestionResult {
    id: string;
    type: EvalQuestionType;
    question: string;
    expectedAnswer: string;
    answer: string;
    controlEvents: EvalControlEvents;
    capturedContext: CapturedContext;
    confidence: ConfidenceResult | null;
    scores: EvalScores;
    shadowScores?: EvalScores;
    shadowAnswer?: string;
    shadowControlEvents?: EvalControlEvents;
    shadowCapturedContext?: CapturedContext;
    telemetry?: EvidenceQueryTelemetrySnapshot;
    shadowTelemetry?: EvidenceQueryTelemetrySnapshot;
    contractValidation?: ValidationReport;
    shadowContractValidation?: ValidationReport;
    shadowNotes?: string[];
    notes: string[];
    error?: string;
    /** Which production path answered this question -- see `EvalAnswerPath`. */
    answerPath?: EvalAnswerPath;
}

export interface ArtifactAvailability {
    vectorIndex: boolean;
    symbols: boolean;
    manifest: boolean;
    project: boolean;
    files: boolean;
    modules: boolean;
    conceptMap: boolean;
    callGraphV2: boolean;
    behavioralPaths: boolean;
    validationReport: boolean;
}

export interface EvalRunOptions {
    repoPath: string;
    questionsPath: string;
    mode?: EvalMode;
    threshold: number;
    prepare: boolean;
    useExistingArtifacts?: boolean;
    shadowEval?: boolean;
    outputDir?: string;
}

export interface RegressionAlert {
    dimension: string;
    previousScore: number;
    currentScore: number;
}

export interface EvalRunSummary {
    totalQuestions: number;
    threshold: number;
    overallScore: number;
    passed: boolean;
    byType: Record<string, {
        count: number;
        avgLocationAccuracy: number | null;
        avgGrounding: number | null;
        avgHonestUncertainty: number | null;
        avgFlow: number | null;
        avgProvenanceAccuracy: number | null;
        avgStalenessHandling: number | null;
        composite: number;
        avgShadowLocationAccuracy?: number | null;
        avgShadowGrounding?: number | null;
        avgShadowHonestUncertainty?: number | null;
        avgShadowFlow?: number | null;
        avgShadowProvenanceAccuracy?: number | null;
        avgShadowStalenessHandling?: number | null;
        shadowComposite?: number;
    }>;
    /**
     * The same questions bucketed by which production path answered them, so the `explanation`
     * type's score is never read as one capability when it is in fact two (see `EvalAnswerPath`).
     * Additive and separate from `byType`, which keeps its existing keys so run-to-run regression
     * comparison stays continuous.
     */
    byAnswerPath?: Record<string, {
        count: number;
        composite: number;
        types: string[];
    }>;
    /**
     * Calibration check (ledger #49): the same questions bucketed by the confidence level the
     * user was shown, with mean composite correctness per bucket. A calibrated badge has
     * high > medium > low. `none` = no confidence was emitted (the explain_selection path has no
     * onConfidence, or the run errored). `gateDerived` counts how many of the bucket's levels came
     * from confidenceFromGate() rather than the provisional pre-generation badge. Additive.
     */
    byConfidenceLevel?: Record<string, {
        count: number;
        composite: number;
        gateDerived: number;
    }>;
    weakQuestionTypes: Array<{ type: string; composite: number; likelyCause: string }>;
    regressions: RegressionAlert[];
}

export interface EvalRunResult {
    schemaVersion: '1.0';
    runId: string;
    startedAt: string;
    completedAt: string;
    repoPath: string;
    repoguideDir: string;
    questionsPath: string;
    mode?: EvalMode;
    questionSetName: string;
    datasetVersion?: string;
    targetRepoHint?: string;
    evaluationMode: EvalMode;
    artifactAvailability: ArtifactAvailability;
    healthReport?: UnderstandingHealthReport;
    results: EvalQuestionResult[];
    architectureRegression: ValidationReport;
    summary: EvalRunSummary;
    previousRun?: {
        runId: string;
        overallScore: number;
        delta: number;
    };
}

/**
 * Which production answer path a question was actually routed through.
 *
 * These are two genuinely different shipped capabilities, not two ways of asking the same
 * thing, so their scores must never be blended into one unlabelled number:
 * - `query` is the chat/MCP path (`QueryDispatcher.query`): the question drives planning and
 *   retrieval, and the evidence-answer prompt synthesizes from the retrieved packet.
 * - `explain_selection` is the editor's "Explain this code" command
 *   (`repoguide.explain`, editor/context menu -> `QueryDispatcher.explainSelection`): the
 *   USER'S SELECTION seeds planning, `allowLLMPlanning` is false, the selected text is placed
 *   in the packet directly, and a different prompt is used. It still plans, retrieves and
 *   gates -- it is not "retrieval-free" -- but it measures a different capability.
 */
export type EvalAnswerPath = 'query' | 'explain_selection';

export interface PipelineQuestionOutput {
    answer: string;
    controlEvents: EvalControlEvents;
    capturedContext: CapturedContext;
    confidence: ConfidenceResult | null;
    rawAnswerContexts: AnswerContext[];
    telemetry?: EvidenceQueryTelemetrySnapshot;
    answerPath?: EvalAnswerPath;
}
