import test from 'node:test';
import * as assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

const ROOT = path.join(__dirname, '..', '..', '..');
const DEMO = path.join(ROOT, 'scripts', 'demo.js');
const FIXTURE = path.join(ROOT, 'test', 'fixtures', 'demo-repo');

function snapshot(dir: string): Record<string, string> {
    return Object.fromEntries(fs.readdirSync(dir, { recursive: true, withFileTypes: true })
        .filter(e => e.isFile())
        .map(e => path.join(e.parentPath, e.name))
        .map(f => [path.relative(dir, f), fs.readFileSync(f, 'utf8')]));
}

test('npm run demo: briefing, one of each verdict, nothing left behind, no local paths', () => {
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'demo-test-'));
    try {
        const before = snapshot(FIXTURE);
        const env = { ...process.env, TEMP: temp, TMP: temp, TMPDIR: temp };
        const { status, stdout, stderr } = spawnSync(process.execPath, [DEMO], { encoding: 'utf8', env });

        assert.equal(status, 0, stderr);
        assert.equal(stderr, '');
        assert.match(stdout, /method changed Connection\.ping\(\) \(lib\/connection\.js:12\)/);
        assert.match(stdout, /CLOSE_TIMEOUT changed from 30000 to 10000 \(lib\/constants\.js:4\)/);
        for (const verdict of ['CONFIRMED', 'CONTRADICTED', 'CANNOT DETERMINE']) {
            assert.equal(stdout.split(`    ${verdict}  `).length - 1, 1, `one ${verdict}`);
        }
        assert.ok(!stdout.includes(temp) && !stdout.includes(ROOT) && !stdout.includes(os.homedir()), 'no absolute path');
        assert.doesNotMatch(stdout, /^\s+at .+:\d+:\d+/m, 'no stack trace');
        assert.deepEqual(fs.readdirSync(temp), [], 'temporary copy removed');
        assert.deepEqual(snapshot(FIXTURE), before, 'fixture unchanged');
    } finally {
        fs.rmSync(temp, { recursive: true, force: true });
    }
});

test('npm run demo: a missing prerequisite is one clear message, not a stack trace', () => {
    // Without a PATH there is no git; node itself is started by absolute path.
    const env: NodeJS.ProcessEnv = { ...process.env };
    for (const key of Object.keys(env).filter(k => k.toLowerCase() === 'path')) {
        delete env[key];
    }
    env.PATH = '';
    const { status, stderr } = spawnSync(process.execPath, [DEMO], { encoding: 'utf8', env });
    assert.equal(status, 1);
    assert.match(stderr, /The demo stopped: Git is needed/);
    assert.doesNotMatch(stderr, /^\s+at /m);
});
