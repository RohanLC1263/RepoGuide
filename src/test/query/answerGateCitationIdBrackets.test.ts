import test from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { AnswerGate } from '../../query/answerGate';
import { EvidencePacket, EvidenceItem } from '../../query/evidencePacket';
import { EvidencePlan } from '../../query/evidencePlanTypes';

/**
 * Ledger #64. `evidencePrompt.ts` / `evidenceExplainSelectionPrompt.ts` instruct the model to cite
 * evidence as `[id: <item.id>]`. Two REAL evidence ids are compound strings
 * (`data/sampler.go::sample::function::57`, built by `logicalUnitExtractor.ts`'s `buildUnit()`)
 * or bare fact hashes -- not the short decimal number `evidencePrompt.ts`'s own illustrative
 * example shows. Two separate checks read a citation's own segments as claims instead of
 * metadata:
 *   - check 1 (numeric claims) flagged a citation's own trailing line number.
 *   - check 6a2 (citationVerifier.ts) paired a citation's own kind/role segment (a snake_case-
 *     shaped word) against the citation's own file path as a claimed symbol.
 *
 * Both reproductions below use the answer text captured live from a real, unfamiliar-repo run
 * (`docs/engineering-log/REPOGUIDE_CAPABILITY_REPORT_2026-09-14.md` §7.2, `sm_flow_1`/`rb_num_1`)
 * -- byte-identical citation brackets, not a hand-simplified stand-in.
 */

function basePlan(): EvidencePlan {
    return {
        originalQuery: 'q', normalizedQuery: 'q', queryType: 'architecture' as any, requiredEvidence: [],
        symbolHints: [], fileHints: [], factTypes: [], unitTypes: [], fileScope: 'workspace' as any,
        retrievalStrategy: 'hybrid' as any, mustExcludeRoles: [], diagnostics: [], confidence_mode: 'exact'
    };
}

function item(overrides: Partial<EvidenceItem>): EvidenceItem {
    return {
        id: 'item-1', file: '', startLine: 1, endLine: 1, role: 'implementation', type: 'snippet',
        content: '', retrieval_signal: 'test', score: 1, confidence: 1, extractionMethod: 'heuristic',
        ...overrides
    };
}

/** Grounding volume so a test isolating one check isn't also flagged thin by check 6d. */
function baselineItems(): EvidenceItem[] {
    return [item({ id: 'baseline-1' }), item({ id: 'baseline-2' }), item({ id: 'baseline-3' })];
}

function packet(items: EvidenceItem[], facts: EvidenceItem[] = []): EvidencePacket {
    return {
        query: 'q', plan: basePlan(), items: [...items, ...baselineItems()], facts,
        coverage: [], gaps: [], diagnostics: [], coverageScore: 1, matchedEvidenceTypes: []
    };
}

function tmpRepo(files: Record<string, string>): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rg-citation-id-'));
    for (const [rel, content] of Object.entries(files)) {
        const abs = path.join(dir, rel);
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        fs.writeFileSync(abs, content, 'utf8');
    }
    return dir;
}

// --- Check 1 (numeric claims): sm_flow_1 reproduction ------------------------------------------

/** Byte-identical to the model's real draft, captured live against sqshq/sampler (Go). Five
 *  `[id: ...]` citations, each ending in a real digit run: 57, 81, 157, 195, 290. */
const SM_FLOW_1_ANSWER = `To understand the flow from a run chart item's sample script producing output to that value being plotted, we need to follow the flow of data and function calls from the sample script execution to the final plot. Here's a step-by-step breakdown:

1. **Sample Script Execution**:
   - A run chart item has a \`sampleScript\` that is executed periodically. This script is defined in the configuration and is responsible for fetching or calculating a value.
   - When the script is executed, it runs in a shell environment. The script's output is captured and sent to the system.

2. **Output Handling**:
   - The output from the script is received by the \`data/sampler.go\` file, specifically in the \`sample\` function [id: data/sampler.go::sample::function::57].
   - This function processes the output. If the output is non-empty, it creates a new \`Sample\` object with the label, value, and color of the item, and sends it to the \`SampleChannel\` of the \`Consumer\`.

3. **Consumer Handling**:
   - The \`Consumer\` receives the \`Sample\` object and sends it to the \`SampleChannel\` of the \`RunChart\` [id: component/runchart/runchart.go::NewRunChart::function::81].
   - The \`RunChart\` listens for samples on this channel and processes them.

4. **Sample Consumption**:
   - When a sample is received, it is processed by the \`consumeSample\` function in \`component/runchart/runchart.go\` [id: component/runchart/runchart.go::consumeSample::function::157].
   - This function parses the sample value using \`util.ParseFloat\` [id: d53c4fd4de3049ddc0217d7f3e53d497].
   - If parsing is successful, it updates the chart's state, including adding the new sample to the line data and updating the extrema.

5. **Plotting**:
   - The \`renderLines\` function in \`component/runchart/runchart.go\` [id: component/runchart/runchart.go::renderLines::function::195] is responsible for rendering the chart.
   - This function iterates over the lines and their points, calculating the coordinates and drawing lines on a buffer.
   - The new sample point is included in the rendering process, causing the chart to update and display the new value.

6. **Trimming Out of Range Values**:
   - To prevent the chart from becoming cluttered with old data, the \`trimOutOfRangeValues\` function [id: component/runchart/runchart.go::trimOutOfRangeValues::function::290] is called periodically.
   - This function removes points that are outside a certain time range, ensuring the chart only displays relevant data.

In summary, the process from a run chart item's sample script producing output to that value being plotted involves executing the script, capturing its output, processing the output to create a sample, sending the sample to the chart, updating the chart's state, and finally rendering the updated chart.`;

function samplerFlowPacket(): EvidencePacket {
    return packet([
        item({ id: 'data/sampler.go::sample::function::57', file: 'data/sampler.go', content: 'func (s *Sampler) sample(item *Item, options config.Options) { ... }' }),
        item({ id: 'component/runchart/runchart.go::NewRunChart::function::81', file: 'component/runchart/runchart.go', content: 'func NewRunChart(c config.RunChartConfig, palette console.Palette) *RunChart { ... }' }),
        item({ id: 'component/runchart/runchart.go::consumeSample::function::157', file: 'component/runchart/runchart.go', content: 'func (c *RunChart) consumeSample(sample *data.Sample) { ... }' }),
        item({ id: 'component/runchart/runchart.go::renderLines::function::195', file: 'component/runchart/runchart.go', content: 'func (c *RunChart) renderLines(buffer *ui.Buffer) { ... }' }),
        item({ id: 'component/runchart/runchart.go::trimOutOfRangeValues::function::290', file: 'component/runchart/runchart.go', content: 'func (c *RunChart) trimOutOfRangeValues(maxSize int) { ... }' })
    ], [
        item({ id: 'd53c4fd4de3049ddc0217d7f3e53d497', file: 'component/util/parse.go', content: 'func ParseFloat(s string) (float64, error) { ... }', type: 'call_site', symbol: 'ParseFloat' })
    ]);
}

test('check 1: a real, correct flow answer citing evidence per the prompt convention is no longer blocked on its own citation line numbers (sm_flow_1 reproduction)', () => {
    const gate = new AnswerGate();
    const result = gate.verify(SM_FLOW_1_ANSWER, samplerFlowPacket(), undefined, undefined);
    for (const n of ['57', '81', '157', '195', '290']) {
        assert.ok(!result.unsupported_claims.includes(`Numeric: ${n}`), `${n} must not be reported as an unsupported numeric claim`);
    }
    assert.notEqual(result.outcome, 'block');
});

test('check 1: a FABRICATED citation bracket does not exempt the number inside it -- only a REAL known id does', () => {
    const gate = new AnswerGate();
    const answer = 'The retry count is set here [id: totally/made/up/path.go::fakeFn::function::99999].';
    const result = gate.verify(answer, samplerFlowPacket(), undefined, undefined);
    assert.ok(result.unsupported_claims.includes('Numeric: 99999'), 'a number inside a bracket with no matching real item/fact id must still be checked');
});

test('check 1: a genuine unsupported numeric claim elsewhere in the SAME answer is still caught', () => {
    const gate = new AnswerGate();
    const answer = `The retry count is 424242, found near the sample function [id: data/sampler.go::sample::function::57].`;
    const result = gate.verify(answer, samplerFlowPacket(), undefined, undefined);
    assert.ok(result.unsupported_claims.includes('Numeric: 424242'), 'a real claim outside any citation bracket must not be exempted');
});

// --- Check 6a2 (citationVerifier.ts): rb_num_1 reproduction -------------------------------------

test('check 6a2: a citation bracket\'s own kind/role segment is no longer read as a claimed symbol (rb_num_1 reproduction)', () => {
    const gate = new AnswerGate();
    const realFileContent = [
        'module StrongMigrations',
        '  self.lock_timeout_retry_delay = 10 # seconds',
        '  def self.lock_timeout_limit',
        '    @lock_timeout_limit = developer_env? ? false : 10',
        '  end',
        'end'
    ].join('\n');
    const workspaceRoot = tmpRepo({ 'lib/strong_migrations.rb': realFileContent });
    const pkt = packet([
        item({ id: 'lib/strong_migrations.rb::block::whole_file_fallback::1', file: 'lib/strong_migrations.rb', content: realFileContent })
    ]);
    // Byte-identical to the drafted substance of the real captured rb_num_1 answer.
    const answer = 'The default lock timeout retry delay is 10 seconds [id: lib/strong_migrations.rb::block::whole_file_fallback::1]. Outside of development and test environments, the default lock_timeout_limit is 10 seconds [id: lib/strong_migrations.rb::block::whole_file_fallback::1].';

    const result = gate.verify(answer, pkt, undefined, workspaceRoot);
    assert.ok(
        !result.unsupported_claims.some(c => c.includes('whole_file_fallback')),
        `the bracket's own "whole_file_fallback" segment must not be reported as a missing symbol, got: ${JSON.stringify(result.unsupported_claims)}`
    );
});

test('check 6a2: a genuine fabricated symbol claim outside any citation bracket is still caught', () => {
    const gate = new AnswerGate();
    const realFileContent = 'module StrongMigrations\nend\n';
    const workspaceRoot = tmpRepo({ 'lib/strong_migrations.rb': realFileContent });
    const pkt = packet([
        item({ id: 'lib/strong_migrations.rb::block::whole_file_fallback::1', file: 'lib/strong_migrations.rb', content: realFileContent })
    ]);
    const answer = 'The gem exposes a helper called totally_fabricated_helper that nobody actually defined, documented in lib/strong_migrations.rb.';

    const result = gate.verify(answer, pkt, undefined, workspaceRoot);
    assert.ok(
        result.unsupported_claims.some(c => c.includes('totally_fabricated_helper')),
        'a genuinely fabricated symbol claim must still be flagged'
    );
});
