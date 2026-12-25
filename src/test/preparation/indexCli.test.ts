import { test } from 'node:test';
import assert from 'node:assert';
import { execFileSync, spawnSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const CLI = path.resolve(__dirname, '../../preparation/indexCli.js');

function run(args: string[]) {
    return spawnSync(process.execPath, [CLI, ...args], {
        encoding: 'utf8',
        env: { ...process.env, REPOGUIDE_EMBEDDINGS: 'off' },
        timeout: 120_000
    });
}

test('npm run index builds an index without VS Code or a model, and leaves git status clean', () => {
    const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'repoguide-index-cli-'));
    try {
        fs.writeFileSync(path.join(repo, 'retry.ts'),
            'export const MAX_RETRIES = 3;\nexport function retry(): number {\n    return MAX_RETRIES;\n}\n');
        execFileSync('git', ['init', '-q'], { cwd: repo });

        const result = run([repo]);

        assert.strictEqual(result.status, 0, result.stderr);
        assert.match(result.stdout, /^Indexed .* units, .* facts\./m);
        assert.strictEqual(result.stdout.trim().split('\n').length, 1, result.stdout);
        // Only Node's own notices may reach stderr, none of the indexer's internal warnings.
        assert.doesNotMatch(result.stderr, /\[Checkpoint/);
        assert.ok(fs.existsSync(path.join(repo, '.repoguide', 'manifest.json')));
        const status = execFileSync('git', ['status', '--porcelain'], { cwd: repo, encoding: 'utf8' });
        assert.ok(!status.includes('.repoguide'), status);
    } finally {
        fs.rmSync(repo, { recursive: true, force: true });
    }
});

test('npm run index without a folder prints usage and exits 2', () => {
    const result = run([]);
    assert.strictEqual(result.status, 2);
    assert.match(result.stderr, /Usage: npm run index/);
});
