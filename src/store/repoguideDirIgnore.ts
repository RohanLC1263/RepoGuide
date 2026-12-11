import * as fs from 'fs';
import * as path from 'path';

/**
 * Keeps `.repoguide/` out of the user's git status (T-019, T-016 F-13). The directory holds
 * the index (code chunks, units, facts, symbols, graphs), questions and answers
 * (`last_query_evidence.json`, Q&A cache), feedback events and logs. A `.gitignore` containing
 * `*` inside it ignores everything there, including itself, without touching the user's own
 * `.gitignore`. Written when the directory is created and added to an existing directory on
 * the next index. It cannot untrack files the user already committed.
 *
 * Never throws: failing to write it must not stop indexing (logged by the caller if needed).
 */
export function ensureRepoguideDirIgnored(repoguideDir: string): boolean {
    try {
        fs.mkdirSync(repoguideDir, { recursive: true });
        const ignorePath = path.join(repoguideDir, '.gitignore');
        if (fs.existsSync(ignorePath)) {
            const existing = fs.readFileSync(ignorePath, 'utf8');
            if (existing.split(/\r?\n/).map(l => l.trim()).includes('*')) {
                return true;
            }
            fs.appendFileSync(ignorePath, `${existing.endsWith('\n') || existing === '' ? '' : '\n'}*\n`, 'utf8');
            return true;
        }
        fs.writeFileSync(ignorePath, '# Written by RepoGuide: this folder is a local index and must not be committed.\n*\n', 'utf8');
        return true;
    } catch {
        return false;
    }
}
