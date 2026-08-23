import test from 'node:test';
import * as assert from 'node:assert/strict';
import * as path from 'path';
import { isAbsolutePathAnyOs, toWorkspaceRelativePath } from '../../store/pathNormalization';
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

test('toWorkspaceRelativePath strips a Windows root on every host (the CI failure)', () => {
    // Verbatim from evidencePacketBuilder.test.ts, which asserted 'src/widget.ts' and got
    // 'C:/workspace/src/widget.ts' on Linux.
    assert.equal(toWorkspaceRelativePath('C:\\workspace\\src\\widget.ts', 'C:\\workspace'), 'src/widget.ts');
    assert.equal(toWorkspaceRelativePath('C:\\workspace\\src\\gadget.ts', 'C:\\workspace'), 'src/gadget.ts');
    assert.equal(toWorkspaceRelativePath('C:/workspace/src/gadget.ts', 'C:\\workspace'), 'src/gadget.ts');
});

test('toWorkspaceRelativePath strips a POSIX root on every host', () => {
    assert.equal(
        toWorkspaceRelativePath('/home/runner/work/repo/src/a.ts', '/home/runner/work/repo'),
        'src/a.ts'
    );
});

test('toWorkspaceRelativePath folds case only for Windows-style paths', () => {
    // Windows filesystems are case-insensitive, so this must still strip.
    assert.equal(toWorkspaceRelativePath('c:\\Workspace\\src\\a.ts', 'C:\\workspace'), 'src/a.ts');
    // POSIX is case-sensitive: a different-cased root is a DIFFERENT directory and must
    // not be silently treated as the workspace.
    assert.equal(
        toWorkspaceRelativePath('/home/Runner/repo/src/a.ts', '/home/runner/repo'),
        '/home/Runner/repo/src/a.ts'
    );
});

test('toWorkspaceRelativePath leaves relative paths alone but normalises slashes', () => {
    assert.equal(toWorkspaceRelativePath('src\\widget.ts', 'C:\\workspace'), 'src/widget.ts');
    assert.equal(toWorkspaceRelativePath('src/widget.ts', '/home/runner/repo'), 'src/widget.ts');
});

test('toWorkspaceRelativePath returns the absolute form for a path outside the root', () => {
    // Deliberately not a '../..' chain: the result is used as a dedup/lookup key, and a
    // fabricated relative chain could collide with a real in-workspace key.
    assert.equal(
        toWorkspaceRelativePath('C:\\elsewhere\\other.ts', 'C:\\workspace'),
        'C:/elsewhere/other.ts'
    );
});

test('a root that merely shares a name prefix is not treated as the workspace', () => {
    // 'C:/workspace-evil/...' must not be relativised against 'C:/workspace'.
    assert.equal(
        toWorkspaceRelativePath('C:\\workspace-evil\\secret.ts', 'C:\\workspace'),
        'C:/workspace-evil/secret.ts'
    );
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
