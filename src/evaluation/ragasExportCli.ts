import * as fs from 'fs';
import * as path from 'path';
import { buildRagasExport, toJsonl } from './ragasExport';
import { loadGoldenQuestionSet } from './goldenQuestionLoader';
import { EvalRunResult } from './types';

/**
 * Emits the RAGAS-schema JSONL for a completed `npm run eval:mini` run.
 *
 * Reads the report that run already wrote rather than re-running the pipeline. That is a
 * deliberate choice: re-running would double the local model time for a 50-100 question set
 * and, worse, would score a DIFFERENT set of answers than the eval report the numbers get
 * compared against. The documented sequence is therefore eval:mini first, this second.
 *
 * Flag style follows src/evaluation/cli.ts rather than inventing a new one.
 */
interface CliArgs {
    repo: string;
    questions: string;
    output: string;
    input?: string;
    help: boolean;
}

main().catch(error => {
    console.error(error instanceof Error ? error.stack : String(error));
    process.exit(1);
});

async function main(): Promise<void> {
    const args = parseArgs(process.argv.slice(2));
    if (args.help) {
        printHelp();
        return;
    }

    const reportPath = args.input ?? path.join(path.resolve(args.repo), '.repoguide', 'eval', 'latest.json');
    if (!fs.existsSync(reportPath)) {
        throw new Error(
            `No eval report at ${reportPath}. Run \`npm run eval:mini -- --repo ${args.repo} ` +
            `--questions ${args.questions}\` first, or pass --input <report.json>.`
        );
    }

    const run = JSON.parse(fs.readFileSync(reportPath, 'utf8')) as EvalRunResult;
    const goldenSet = loadGoldenQuestionSet(args.questions);
    const { samples, diagnostics } = buildRagasExport(run, goldenSet);

    fs.mkdirSync(path.dirname(path.resolve(args.output)), { recursive: true });
    fs.writeFileSync(path.resolve(args.output), toJsonl(samples), 'utf8');

    console.log(`RepoGuide RAGAS export`);
    console.log(`  source report : ${reportPath}`);
    console.log(`  question set  : ${args.questions}`);
    console.log(`  samples       : ${diagnostics.total}`);
    console.log(`  output        : ${path.resolve(args.output)}`);

    // Surfaced rather than silently exported: an all-empty `contexts` column would make
    // Context Precision/Recall read as a retrieval catastrophe when the real cause is that
    // the capture hook did not run.
    if (diagnostics.missingContexts.length) {
        console.warn(
            `  WARNING: ${diagnostics.missingContexts.length} question(s) have NO captured context text ` +
            `(the harness fallback ran, meaning no evaluation token was emitted): ` +
            `${diagnostics.missingContexts.slice(0, 8).join(', ')}` +
            `${diagnostics.missingContexts.length > 8 ? ', ...' : ''}`
        );
    }
    if (diagnostics.emptyContexts.length) {
        console.warn(
            `  NOTE: ${diagnostics.emptyContexts.length} question(s) retrieved zero evidence ` +
            `(capture ran, retrieval genuinely returned nothing): ` +
            `${diagnostics.emptyContexts.slice(0, 8).join(', ')}` +
            `${diagnostics.emptyContexts.length > 8 ? ', ...' : ''}`
        );
    }
    if (diagnostics.missingFromRun.length) {
        console.warn(`  WARNING: in golden set but absent from the run: ${diagnostics.missingFromRun.join(', ')}`);
    }
    if (diagnostics.unexpectedInRun.length) {
        console.warn(`  WARNING: in the run but not in this golden set: ${diagnostics.unexpectedInRun.join(', ')}`);
    }

    if (samples.length === 0) {
        throw new Error('Export produced zero samples -- refusing to write an empty benchmark input.');
    }
}

function parseArgs(argv: string[]): CliArgs {
    const args: CliArgs = { repo: '', questions: '', output: '', help: false };

    for (let i = 0; i < argv.length; i += 1) {
        const arg = argv[i];
        const next = argv[i + 1];
        switch (arg) {
            case '--repo':
                args.repo = requireValue(arg, next);
                i += 1;
                break;
            case '--questions':
                args.questions = requireValue(arg, next);
                i += 1;
                break;
            case '--output':
                args.output = requireValue(arg, next);
                i += 1;
                break;
            case '--input':
                args.input = requireValue(arg, next);
                i += 1;
                break;
            case '--help':
            case '-h':
                args.help = true;
                break;
            default:
                throw new Error(`Unknown argument: ${arg}`);
        }
    }

    if (args.help) {
        return args;
    }
    if (!args.repo) {
        throw new Error('--repo is required');
    }
    if (!args.questions) {
        throw new Error('--questions is required');
    }
    if (!args.output) {
        throw new Error('--output is required');
    }
    if (!fs.existsSync(args.repo)) {
        throw new Error(`Repo path does not exist: ${args.repo}`);
    }
    if (!fs.existsSync(args.questions)) {
        throw new Error(`Questions file does not exist: ${args.questions}`);
    }
    return args;
}

function requireValue(flag: string, value: string | undefined): string {
    if (!value || value.startsWith('--')) {
        throw new Error(`${flag} requires a value`);
    }
    return value;
}

function printHelp(): void {
    console.log(`Usage: npm run eval:ragas-export -- --repo <path> --questions <path> --output <path.jsonl>

  --repo <path>       Repository the eval was run against (used to locate its eval report).
  --questions <path>  Golden question set the run used; cross-checked against the report.
  --output <path>     JSONL file to write, in the schema scripts/ragas_score.py reads.
  --input <path>      Optional explicit eval report JSON. Defaults to
                      <repo>/.repoguide/eval/latest.json.

Run \`npm run eval:mini\` first; this exports that run rather than re-running the pipeline.`);
}
