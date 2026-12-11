import test from 'node:test';
import * as assert from 'node:assert/strict';
import * as path from 'path';
import { isAbsolutePathAnyOs, OUTSIDE_REPO_PREFIX, toRepoRelativePath } from '../../store/pathNormalization';
import { resolveWorkspaceFilePath } from '../../ui/workspacePathResolver';

/**
 * These pin the defect that kept CI red on ubuntu-latest for every run after the real test
 * suite was wired up, while the same suites passed on Windows.
 *
 * Node's `path` aliases to `path.win32` on Windows and `path.posix` everywhere else, so
 * `path.isAbsolute` answers "absolute on the CURRENT host". Every assertion below is
 * written to hold on BOTH hosts, because the whole point is that the answer must not
 * depend on where the code runs. A test that only asserted the host's own convention is
 * precisely what let this through.
 */

test('isAbsolutePathAnyOs recognises Windows-absolute paths on every host', () => {
    // The exact shapes that CI mis-parsed. path.isAbsolute returns false for all of these
    // on Linux, which is the bug.
    assert.equal(isAbsolutePathAnyOs('C:\\workspace\\src\\widget.ts'), true);
    assert.equal(isAbsolutePathAnyOs('C:/workspace/src/gadget.ts'), true);
    assert.equal(isAbsolutePathAnyOs('c:/lower/drive.ts'), true);
    assert.equal(isAbsolutePathAnyOs('\\\\server\\share\\secret.ts'), true, 'UNC is absolute');
});

test('isAbsolutePathAnyOs recognises POSIX-absolute paths on every host', () => {
    assert.equal(isAbsolutePathAnyOs('/home/runner/work/repo/src/a.ts'), true);
    assert.equal(isAbsolutePathAnyOs('/etc/passwd'), true);
});

test('isAbsolutePathAnyOs rejects relative forms, including drive-relative', () => {
    assert.equal(isAbsolutePathAnyOs('src/widget.ts'), false);
    assert.equal(isAbsolutePathAnyOs('./src/widget.ts'), false);
    assert.equal(isAbsolutePathAnyOs('../outside.ts'), false);
    // win32 also calls this NON-absolute: it is relative to the drive's cwd.
    assert.equal(isAbsolutePathAnyOs('C:notabsolute.ts'), false);
    assert.equal(isAbsolutePathAnyOs(''), false);
});

test('toRepoRelativePath strips a Windows root on every host (the CI failure)', () => {
    // Verbatim from evidencePacketBuilder.test.ts, which asserted 'src/widget.ts' and got
    // 'C:/workspace/src/widget.ts' on Linux.
    assert.equal(toRepoRelativePath('C:\\workspace\\src\\widget.ts', 'C:\\workspace'), 'src/widget.ts');
    assert.equal(toRepoRelativePath('C:\\workspace\\src\\gadget.ts', 'C:\\workspace'), 'src/gadget.ts');
    assert.equal(toRepoRelativePath('C:/workspace/src/gadget.ts', 'C:\\workspace'), 'src/gadget.ts');
});

test('toRepoRelativePath strips a POSIX root on every host', () => {
    assert.equal(
        toRepoRelativePath('/home/runner/work/repo/src/a.ts', '/home/runner/work/repo'),
        'src/a.ts'
    );
});

test('toRepoRelativePath folds case only for Windows-style paths', () => {
    // Windows filesystems are case-insensitive, so this must still strip.
    assert.equal(toRepoRelativePath('c:\\Workspace\\src\\a.ts', 'C:\\workspace'), 'src/a.ts');
    // POSIX is case-sensitive: a different-cased root is a DIFFERENT directory and must
    // not be silently treated as the workspace.
    // T-005: outside the root it is never emitted absolute, only as the placeholder.
    const differentCase = toRepoRelativePath('/home/Runner/repo/src/a.ts', '/home/runner/repo');
    assert.ok(differentCase.startsWith(OUTSIDE_REPO_PREFIX + '/'), differentCase);
    assert.ok(differentCase.endsWith('/a.ts'));
});

test('toRepoRelativePath leaves relative paths alone but normalises slashes', () => {
    assert.equal(toRepoRelativePath('src\\widget.ts', 'C:\\workspace'), 'src/widget.ts');
    assert.equal(toRepoRelativePath('src/widget.ts', '/home/runner/repo'), 'src/widget.ts');
});

test('toRepoRelativePath replaces a path outside the root with a placeholder, never the absolute form', () => {
    // Deliberately not a '../..' chain: the result is used as a dedup/lookup key, and a
    // fabricated relative chain could collide with a real in-workspace key. Since T-005 it
    // is not the absolute form either (that leaked the local path): the placeholder keeps
    // the basename and a digest of the full path, so two outside files stay distinct.
    const outside = toRepoRelativePath('C:\\elsewhere\\other.ts', 'C:\\workspace');
    assert.match(outside, /^<outside-repo>\/[0-9a-f]{8}\/other\.ts$/);
    assert.ok(!outside.includes('elsewhere'));
    assert.notEqual(outside, toRepoRelativePath('C:\\elsewhere2\\other.ts', 'C:\\workspace'));
});

test('a root that merely shares a name prefix is not treated as the workspace', () => {
    // 'C:/workspace-evil/...' must not be relativised against 'C:/workspace'.
    const evil = toRepoRelativePath('C:\\workspace-evil\\secret.ts', 'C:\\workspace');
    assert.ok(evil.startsWith(OUTSIDE_REPO_PREFIX + '/'), evil);
    assert.ok(!evil.includes('workspace-evil'));
});

test('SECURITY: a foreign-OS absolute path is refused, not reinterpreted as relative', () => {
    // On Linux, path.isAbsolute called this RELATIVE, so it was joined onto the workspace
    // root and the containment check passed -- returning a path where the function's
    // documented contract promises null. Asserted on both hosts.
    const posixRoot = '/home/runner/project';
    assert.equal(resolveWorkspaceFilePath('C:\\Users\\victim\\.ssh\\id_rsa', posixRoot), null);
    assert.equal(resolveWorkspaceFilePath('\\\\server\\share\\secret.ts', posixRoot), null);

    const winRoot = 'C:\\workspace\\project';
    assert.equal(resolveWorkspaceFilePath('/etc/shadow', winRoot), null);
});

test('SECURITY: ordinary traversal is still refused on every host', () => {
    const root = path.resolve('some', 'workspace');
    assert.equal(resolveWorkspaceFilePath('../../../etc/passwd', root), null);
    assert.equal(resolveWorkspaceFilePath('..', root), null);
    // Backslash traversal must be caught even where path.sep is '/'.
    assert.equal(resolveWorkspaceFilePath('..\\..\\escape.ts', root), null);
});

test('SECURITY: a sibling sharing a name prefix with the workspace is refused', () => {
    const root = path.resolve('workspace', 'project');
    const sibling = path.resolve('workspace', 'project-evil') + path.sep + 'secret.ts';
    assert.equal(resolveWorkspaceFilePath(sibling, root), null);
});

test('an ordinary in-workspace relative path still resolves', () => {
    const root = path.resolve('workspace', 'project');
    const resolved = resolveWorkspaceFilePath('src/app.ts', root);
    assert.ok(resolved, 'a legitimate citation must still resolve');
    assert.ok(resolved!.startsWith(root), 'and must stay inside the workspace');
});
