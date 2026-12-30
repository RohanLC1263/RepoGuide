import { Briefing, ChangeFact } from '../changes/changeTypes';
import { givesValue, ValueSite } from '../answerers/value/valueSites';
import { ValueAnswer, ValueQuestion } from '../answerers/value/valueAnswerer';
import {
    CalledByClaim, CallsClaim, ChangedClaim, ClaimEvidence, CodeClaim, CountClaim, DefinedInClaim, ExistsClaim, ImportsClaim, ValueOfClaim, Verdict
} from './claimTypes';
import { escapeRegExp, fileStem, isProductFile, isRunnableFile, NameLookup, ParsedName, parseName, RepoFacts, VerifiedDefinition } from './repoFacts';
import { compareValues, compareWithUnit } from './valueCompare';

/**
 * One checker per claim type (T-026; the rules are pre-registered in
 * `eval_data/benchmark_fr/claims_S5_prereg.md` section 4). No model, no network. `confirmed` needs
 * a precise fact for every reference; `contradicted` needs a precise fact that says otherwise, and
 * its correction is a template filled with those facts; everything else abstains with a reason.
 */

export interface CheckContext {
    facts: RepoFacts;
    value(question: ValueQuestion): Promise<ValueAnswer>;
    /** The change briefing for `base..HEAD` (committed changes only), or the reason there is none. */
    changes(base: string): Promise<{ briefing: Briefing } | { error: string }>;
    headSha(rev: string): Promise<string | null>;
}

export interface Outcome {
    verdict: Verdict;
    evidence: ClaimEvidence[];
    correction?: string;
    reason?: string;
}

const MAX_EVIDENCE = 12;
const MAX_NAMED = 8;
/** Called without being named at the call site: `new X()`, `with x`, `a[b]`, `len(a)`. */
const IMPLICIT_CALLEE = /^(?:__\w+__|constructor)$/;

function abstain(verdict: Exclude<Verdict, 'confirmed' | 'contradicted'>, reason: string, evidence: ClaimEvidence[] = []): Outcome {
    return { verdict, reason: `${reason}.`.replace(/\.\.$/, '.'), evidence: evidence.slice(0, MAX_EVIDENCE) };
}
const unsure = (reason: string, evidence: ClaimEvidence[] = []) => abstain('cannot_determine', reason, evidence);
const confirm = (evidence: ClaimEvidence[]): Outcome => ({ verdict: 'confirmed', evidence: evidence.slice(0, MAX_EVIDENCE) });
function contradict(correction: string, evidence: ClaimEvidence[]): Outcome {
    return { verdict: 'contradicted', correction, reason: 'The code says something else; see `correction` and `evidence`.', evidence: evidence.slice(0, MAX_EVIDENCE) };
}

function list(items: string[]): string {
    const distinct = [...new Set(items)];
    return distinct.length > MAX_NAMED ? `${distinct.slice(0, MAX_NAMED).join(', ')} and ${distinct.length - MAX_NAMED} more` : distinct.join(', ');
}
const at = (d: { file: string; line: number }) => `${d.file}:${d.line}`;

function definitionEvidence(d: VerifiedDefinition): ClaimEvidence {
    return { kind: 'definition', file: d.file, line: d.keywordLine, symbol: d.label, precision: 'precise', basis: 'index' };
}

function several(name: string, defs: Array<{ file: string; line: number }>): Outcome {
    return unsure(`\`${name}\` has ${defs.length} definitions and the claim does not say which: ${list(defs.map(at))}`,
        defs.map(d => ({ kind: 'definition', file: d.file, line: d.line, symbol: name, precision: 'heuristic', basis: 'several_definitions' })));
}

function notOne(name: string, lookup: Exclude<NameLookup, { kind: 'one' }>): Outcome {
    return lookup.kind === 'many' ? several(name, lookup.defs) : abstain(lookup.verdict, lookup.reason);
}

const notAName = (raw: string) => unsure(/\.(?:pyi?|[cm]?[jt]sx?)$/.test(raw) ? `\`${raw}\` is a file; this claim type needs the name of a function, method, class or value` : `\`${raw}\` is not a plain code name (\`name\` or \`Class.method\`)`);

/** Resolves an optional `file` field; an Outcome when it does not name one file. */
async function claimFile(ctx: CheckContext, file: string | undefined): Promise<{ file?: string } | { outcome: Outcome }> {
    if (file === undefined) {
        return {};
    }
    const r = await ctx.facts.resolveFile(file);
    if (r.kind === 'one') {
        if (!ctx.facts.isIndexed(r.file)) {
            return { outcome: abstain('not_indexed', `${r.file} is not covered by the index`) };
        }
        return { file: r.file };
    }
    return { outcome: r.kind === 'many' ? unsure(`the path ${file} matches ${r.files.length} files: ${list(r.files)}`) : abstain('not_found', `there is no file ${file} in the working tree`) };
}

// ---------------------------------------------------------------------------------------------
// exists, defined_in

function kindMatches(d: VerifiedDefinition, kind: ExistsClaim['kind']): boolean {
    return !kind || kind === 'any' || d.kind === kind;
}

async function definitionsNamed(ctx: CheckContext, parsed: ParsedName): Promise<{ defs: VerifiedDefinition[]; stale: number; elsewhere: VerifiedDefinition[] }> {
    const { verified, stale } = ctx.facts.definitionsOf(parsed.name);
    const inScope = verified.filter(d => !parsed.qualifier || ctx.facts.matchesQualifier(d, parsed.qualifier));
    return { defs: inScope.filter(d => isProductFile(d.file)), stale: stale.length, elsewhere: inScope.filter(d => !isProductFile(d.file)) };
}

async function checkExists(claim: ExistsClaim, ctx: CheckContext): Promise<Outcome> {
    const parsed = parseName(claim.subject);
    if (!parsed) {
        return notAName(claim.subject);
    }
    const { defs, stale, elsewhere } = await definitionsNamed(ctx, parsed);
    const matching = defs.filter(d => kindMatches(d, claim.kind));
    if (matching.length > 0) {
        const evidence = matching.map(definitionEvidence);
        return claim.negated
            ? contradict(`\`${claim.subject}\` is defined at ${list(matching.map(d => at({ file: d.file, line: d.keywordLine })))}.`, evidence)
            : confirm(evidence);
    }
    if (defs.length > 0) {
        return unsure(`\`${claim.subject}\` is defined, but as a ${list(defs.map(d => d.kind))}, not a ${claim.kind}`, defs.map(definitionEvidence));
    }
    if (elsewhere.length > 0) {
        return unsure(`\`${claim.subject}\` is defined only outside product code (tests or examples): ${list(elsewhere.map(d => at({ file: d.file, line: d.keywordLine })))}`);
    }
    if (stale > 0) {
        return unsure(`the index's definition of \`${parsed.name}\` no longer matches the file; the index may be out of date`);
    }
    const lookup = await ctx.facts.unknownName(parsed.name);
    return abstain(lookup.verdict, lookup.reason);
}

async function checkDefinedIn(claim: DefinedInClaim, ctx: CheckContext): Promise<Outcome> {
    const parsed = parseName(claim.subject);
    if (!parsed) {
        return notAName(claim.subject);
    }
    const target = await ctx.facts.resolveFile(claim.file);
    if (target.kind === 'many') {
        return unsure(`the path ${claim.file} matches ${target.files.length} files: ${list(target.files)}`);
    }
    const { defs, stale } = await definitionsNamed(ctx, parsed);
    if (target.kind === 'one' && !isProductFile(target.file)) {
        return unsure(`${target.file} is not product code (tests, examples or documentation), which Release 0 does not check`);
    }
    if (stale > 0) {
        return unsure(`an index definition of \`${parsed.name}\` no longer matches the file; the index may be out of date`);
    }
    if (defs.length === 0) {
        const lookup = await ctx.facts.unknownName(parsed.name);
        return abstain(lookup.verdict, parsed.qualifier && ctx.facts.definitionsOf(parsed.name).verified.length > 0
            ? `\`${parsed.name}\` is defined in the code, but not directly on \`${parsed.qualifier}\`` : lookup.reason);
    }
    const here = target.kind === 'one' ? defs.filter(d => d.file === target.file) : [];
    const places = list((here.length ? here : defs).map(d => at({ file: d.file, line: d.keywordLine })));
    if (here.length > 0) {
        const ofKind = here.filter(d => kindMatches(d, claim.kind));
        if (ofKind.length === 0) {
            return unsure(`\`${claim.subject}\` is defined there, but as a ${list(here.map(d => d.kind))}, not a ${claim.kind}`, here.map(definitionEvidence));
        }
        if (claim.line === undefined || ofKind.some(d => d.keywordLine === claim.line)) {
            return confirm(ofKind.filter(d => claim.line === undefined || d.keywordLine === claim.line).map(definitionEvidence));
        }
        if (ctx.facts.definitionLikeLines((target as { file: string }).file, parsed.name).includes(claim.line)) {
            return unsure(`line ${claim.line} also looks like a definition of \`${parsed.name}\`; the index has it at ${places}`, here.map(definitionEvidence));
        }
        return contradict(`\`${claim.subject}\` is defined at ${places}, not at line ${claim.line}.`, here.map(definitionEvidence));
    }
    if (target.kind === 'one' && ctx.facts.definitionLikeLines(target.file, parsed.name).length > 0) {
        return unsure(`${target.file} has a line that looks like a definition of \`${parsed.name}\` which the index does not hold; the index has it at ${places}`, defs.map(definitionEvidence));
    }
    return contradict(`\`${claim.subject}\` is defined at ${places}, not in ${claim.file}${target.kind === 'none' ? ' (there is no such file)' : ''}.`, defs.map(definitionEvidence));
}

// ---------------------------------------------------------------------------------------------
// calls, called_by

type CallRelation =
    | { state: 'calls'; evidence: ClaimEvidence[] }
    | { state: 'no_call'; evidence: ClaimEvidence[]; correction: string }
    | { state: 'unsure'; outcome: Outcome };

/** Does `caller` call `callee` directly? Both sides are already one definition each. */
function relate(ctx: CheckContext, caller: VerifiedDefinition, callee: VerifiedDefinition): CallRelation {
    const { facts } = ctx;
    const name = callee.symbol;
    const calls = facts.callsFrom(caller);
    const toCallee = calls.filter(c => c.callee.id === callee.nodeId);
    const evidence = (sites: typeof calls): ClaimEvidence[] => sites.map(c => ({
        kind: c.precision === 'precise' ? 'call' : 'possible_call', file: caller.file, line: c.line, symbol: caller.label,
        target: c.callee.id === callee.nodeId ? callee.label : c.callee.symbol, precision: c.precision, basis: c.basis
    }));
    const precise = toCallee.filter(c => c.precision === 'precise');
    if (precise.length > 0) {
        return { state: 'calls', evidence: evidence(precise) };
    }
    const no = (reason: string, e: ClaimEvidence[] = []): CallRelation => ({ state: 'unsure', outcome: unsure(reason, e) });
    const named = calls.filter(c => c.callee.symbol === name);
    if (named.length > 0) {
        return no(toCallee.length > 0
            ? `the only evidence is heuristic: a call at ${list(toCallee.map(c => at({ file: caller.file, line: c.line })))} was matched to \`${callee.label}\` by name (${toCallee[0].basis}), not resolved`
            : `\`${caller.label}\` calls something named \`${name}\` that resolves to another definition`, evidence(named));
    }
    const unresolved = facts.unresolvedFrom(caller).filter(u => (u.callee.split('.').pop() ?? '').replace(/\(\)$/, '') === name);
    if (unresolved.length > 0) {
        return no(`\`${caller.label}\` has a call to \`${unresolved[0].callee}\` whose target could not be resolved (the receiver's type is unknown)`,
            unresolved.map(u => ({ kind: 'possible_call', file: u.filePath, line: u.line, symbol: caller.label, target: u.callee, precision: 'heuristic', basis: 'unresolved_receiver' })));
    }
    const end = caller.endLine ?? caller.line;
    const body = facts.slice(caller.file, caller.line, end);
    const word = new RegExp(`(?<![\\w$])${escapeRegExp(name)}(?![\\w$])`);
    if (word.test(body)) {
        const line = caller.line + body.split('\n').findIndex(l => word.test(l));
        return no(`the name \`${name}\` occurs in \`${caller.label}\` (${at({ file: caller.file, line })}), but not as a call the index resolved`,
            [{ kind: 'name_in_body', file: caller.file, line, symbol: name, precision: 'heuristic', basis: 'text' }]);
    }
    if (IMPLICIT_CALLEE.test(name)) {
        return no(`\`${name}\` is called implicitly by the language, without its name at the call site`);
    }
    if (callee.kind === 'class' && /\bsuper\s*\(|\bcls\s*\(|__class__\s*\(|\btype\s*\([^)]*\)\s*\(|\bthis\.constructor\s*\(/.test(body)) {
        return no(`\`${caller.label}\` creates an object whose class is decided at run time`);
    }
    if (/\bgetattr\s*\(|\bimportlib\b|\]\s*\(|\beval\s*\(/.test(body)) {
        return no(`\`${caller.label}\` contains a call chosen at run time (by index or by name)`);
    }
    const alias = new RegExp(`(?<![\\w$])${escapeRegExp(name)}\\s+as\\s+\\w|(?<![\\w$])${escapeRegExp(name)}\\s*:\\s*\\w+[^{}]*\\}\\s*=|=\\s*(?:[\\w$]+\\.)*${escapeRegExp(name)}\\s*(?:[;,]|$)`, 'm');
    if (alias.test(facts.text(caller.file)?.text ?? '')) {
        return no(`${caller.file} gives \`${name}\` another name, which \`${caller.label}\` may call`);
    }
    const known = calls.filter(c => c.precision === 'precise');
    const correction = `No call to \`${callee.label}\` is written in \`${caller.label}\` (${caller.file}:${caller.keywordLine}-${end})` +
        (known.length ? `. The calls the index resolved there: ${list(known.map(c => `\`${c.callee.symbol}\` (line ${c.line})`))}.` : '.');
    return { state: 'no_call', correction, evidence: [definitionEvidence(caller), definitionEvidence(callee), ...evidence(known)] };
}

/** The subject is handed over as a value (callback, listener, table entry): who calls it is a run-time question. */
async function passedAsValue(ctx: CheckContext, callee: VerifiedDefinition): Promise<{ file: string; line: number } | undefined> {
    const { code } = await ctx.facts.occurrencesOf(callee.symbol);
    return code.find(o => {
        if (!isRunnableFile(o.file) || (o.file === callee.file && o.line === callee.keywordLine)) {
            return false;
        }
        const after = o.text.slice(o.column + callee.symbol.length);
        const importLine = ctx.facts.importsOf(o.file).some(i => o.line >= i.line && o.line <= i.endLine);
        return !importLine && !/^\s*(?:\?\.)?\(/.test(after);
    });
}

interface Sides {
    caller: VerifiedDefinition;
    callee: VerifiedDefinition;
    /** The caller was named without its class, and its name is also a string in the code: another function may get that name at run time. */
    generated?: { file: string; line: number };
}

async function pair(ctx: CheckContext, callerText: string, calleeText: string, files: { caller?: string; callee?: string }): Promise<Sides | { outcome: Outcome }> {
    const callerName = parseName(callerText);
    const calleeName = parseName(calleeText);
    if (!callerName || !calleeName) {
        return { outcome: notAName(callerName ? calleeText : callerText) };
    }
    const callerFile = await claimFile(ctx, files.caller);
    const calleeFile = await claimFile(ctx, files.callee);
    if ('outcome' in callerFile || 'outcome' in calleeFile) {
        return { outcome: 'outcome' in callerFile ? callerFile.outcome : (calleeFile as { outcome: Outcome }).outcome };
    }
    const caller = await ctx.facts.resolveCallable(callerName, { file: callerFile.file });
    if (caller.kind !== 'one') {
        return { outcome: notOne(callerText, caller) };
    }
    const callee = await ctx.facts.resolveCallable(calleeName, { file: calleeFile.file, selfClass: caller.def.className });
    if (callee.kind !== 'one') {
        return { outcome: notOne(calleeText, callee) };
    }
    const generated = callerName.qualifier || files.caller ? undefined : await ctx.facts.quotedAt(callerName.name);
    return { caller: caller.def, callee: callee.def, ...(generated ? { generated } : {}) };
}

async function callOutcome(ctx: CheckContext, sides: Sides, negated: boolean | undefined): Promise<Outcome> {
    const r = relate(ctx, sides.caller, sides.callee);
    if (r.state === 'unsure') {
        return r.outcome;
    }
    if (r.state === 'calls') {
        return negated
            ? contradict(`\`${sides.caller.label}\` calls \`${sides.callee.label}\` at ${list(r.evidence.map(e => at({ file: e.file, line: e.line ?? 0 })))}.`, r.evidence)
            : confirm(r.evidence);
    }
    if (sides.generated) {
        return unsure(`\`${sides.caller.label}\` does not call it, but \`${sides.caller.symbol}\` is also a string at ${at(sides.generated)}, so another function may get that name at run time; name the class`, r.evidence);
    }
    if (!negated) {
        return contradict(r.correction, r.evidence);
    }
    const value = await passedAsValue(ctx, sides.callee);
    return value ? unsure(`\`${sides.callee.label}\` is also passed as a value (${at(value)}), so it may be called at run time without its name`) : confirm(r.evidence);
}

async function checkCalls(claim: CallsClaim, ctx: CheckContext): Promise<Outcome> {
    const sides = await pair(ctx, claim.subject, claim.object, { caller: claim.file });
    return 'outcome' in sides ? sides.outcome : callOutcome(ctx, sides, claim.negated);
}

interface CallerList {
    sites: ReturnType<RepoFacts['callersOf']>;
    /** Every product-code occurrence of the name is the definition or a precise call site. */
    complete: boolean;
    gap?: string;
    /** Occurrences that are calls (several on one line count separately). */
    callCount: number;
}

async function callerList(ctx: CheckContext, callee: VerifiedDefinition): Promise<CallerList> {
    const sites = ctx.facts.callersOf(callee);
    const o = await ctx.facts.occurrencesOf(callee.symbol);
    const precise = new Set(sites.filter(s => s.precision === 'precise').map(s => `${s.file}:${s.line}`));
    const other = o.code.filter(h => !(h.file === callee.file && h.line === callee.keywordLine) && !precise.has(`${h.file}:${h.line}`));
    const complete = o.complete && other.length === 0;
    return {
        sites, complete,
        callCount: o.code.filter(h => precise.has(`${h.file}:${h.line}`)).length,
        ...(complete ? {} : { gap: other.length ? `\`${callee.symbol}\` also occurs at ${list(other.map(at))}, which the index did not resolve to a call of this definition` : 'the text search stopped early' })
    };
}

function callerEvidence(ctx: CheckContext, callee: VerifiedDefinition, sites: CallerList['sites']): ClaimEvidence[] {
    return sites.map(s => ({
        kind: s.precision === 'precise' ? 'call' : 'possible_call', file: s.file, line: s.line,
        symbol: callerLabel(ctx, s), target: callee.label, precision: s.precision, basis: s.basis
    }));
}

function callerLabel(ctx: CheckContext, s: { file: string; line: number }): string {
    const n = ctx.facts.enclosing(s.file, s.line).outer;
    return n ? (n.className ? `${n.className}.${n.symbol}` : n.symbol ?? '') : `module code in ${s.file}`;
}

async function checkCalledBy(claim: CalledByClaim, ctx: CheckContext): Promise<Outcome> {
    const sides = await pair(ctx, claim.object, claim.subject, { callee: claim.file });
    if ('outcome' in sides) {
        return sides.outcome;
    }
    if (!claim.only) {
        return callOutcome(ctx, sides, claim.negated);
    }
    if (claim.negated) {
        return unsure('a claim that is both `only` and `negated` does not say one thing');
    }
    const { caller, callee } = sides;
    const { sites, complete, gap } = await callerList(ctx, callee);
    const precise = sites.filter(s => s.precision === 'precise');
    const inside = (s: { file: string; line: number }) => s.file === caller.file && s.line >= caller.line && s.line <= (caller.endLine ?? caller.line);
    const others = precise.filter(s => !inside(s));
    if (others.length > 0) {
        return contradict(`\`${callee.label}\` has ${precise.length === 1 ? 'a caller' : 'callers'} other than \`${caller.label}\`: ${list(others.map(s => `\`${callerLabel(ctx, s)}\` (${at(s)})`))}.`, callerEvidence(ctx, callee, [...others, ...precise.filter(inside)]));
    }
    if (precise.length > 0 && complete) {
        return confirm(callerEvidence(ctx, callee, precise));
    }
    return unsure(precise.length === 0
        ? `the index has no resolved call of \`${callee.label}\` in product code`
        : `\`${caller.label}\` does call it, but the list of callers is not known to be complete: ${gap}`, callerEvidence(ctx, callee, sites));
}

// ---------------------------------------------------------------------------------------------
// imports

async function checkImports(claim: ImportsClaim, ctx: CheckContext): Promise<Outcome> {
    const { facts } = ctx;
    const from = await claimFile(ctx, claim.subject);
    if ('outcome' in from) {
        return from.outcome;
    }
    const file = from.file as string;
    if (!isProductFile(file) || !/\.(?:pyi?|[cm]?[jt]sx?)$/.test(file)) {
        return unsure(`${file} is not Python, JavaScript or TypeScript product code`);
    }
    const target = await importTarget(ctx, claim.object, file);
    if ('outcome' in target) {
        return target.outcome;
    }
    const statements = facts.importsOf(file);
    const hits = statements.filter(s => s.targets.includes(target.file));
    const evidence: ClaimEvidence[] = hits.map(s => ({ kind: 'import', file, line: s.line, symbol: file, target: target.file, precision: 'precise', basis: 'import' }));
    if (hits.length > 0) {
        const missing = (claim.names ?? []).filter(n => !hits.some(s => new RegExp(`(?<![\\w$])${escapeRegExp(n)}(?![\\w$])`).test(s.text.replace(/['"][^'"]*['"]/g, ''))));
        if (missing.length > 0) {
            return unsure(`${file} imports ${target.file}, but the statement does not name ${list(missing.map(n => `\`${n}\``))}`, evidence);
        }
        return claim.negated ? contradict(`${file} imports ${target.file} at line ${list(hits.map(s => String(s.line)))}.`, evidence) : confirm(evidence);
    }
    const stem = fileStem(target.file);
    const word = stem === 'index' || stem === '__init__' ? target.file.split('/').slice(-2)[0] : stem;
    const mention = (facts.text(file)?.lines ?? []).findIndex(l => /\b(?:import|require|from|importlib|__import__)\b/.test(l) && new RegExp(`(?<![\\w$])${escapeRegExp(word)}(?![\\w$])`).test(l));
    const inStatement = statements.find(s => new RegExp(`(?<![\\w$])${escapeRegExp(word)}(?![\\w$])`).test(s.text));
    if (mention >= 0 || inStatement) {
        return unsure(`an import line of ${file} names \`${word}\` (line ${inStatement?.line ?? mention + 1}), but it does not resolve to ${target.file}`);
    }
    const own = statements.flatMap(s => s.targets.map(t => ({ t, line: s.line })));
    const known: ClaimEvidence[] = own.map(o => ({ kind: 'import', file, line: o.line, symbol: file, target: o.t, precision: 'precise', basis: 'import' }));
    return claim.negated ? confirm([{ kind: 'file', file, precision: 'precise', basis: 'import_statements' }, ...known])
        : contradict(`${file} has no import of ${target.file}. ${own.length ? `Repository files it imports: ${list(own.map(o => `${o.t} (line ${o.line})`))}.` : 'It imports no repository file.'}`,
            known.length ? known : [{ kind: 'file', file, precision: 'precise', basis: 'import_statements' }]);
}

/** The repo file an import claim's object means: a path, a relative specifier or a dotted module. */
async function importTarget(ctx: CheckContext, object: string, fromFile: string): Promise<{ file: string } | { outcome: Outcome }> {
    const { facts } = ctx;
    const text = object.trim().replace(/\\/g, '/');
    if (/^\.\.?\//.test(text) && !/\.pyi?$/.test(fromFile)) {
        const [file] = facts.resolveSpecifier(text, fromFile);
        return file ? { file } : { outcome: unsure(`\`${object}\` does not resolve to a file from ${fromFile}`) };
    }
    const candidates: string[] = [];
    const looksLikePath = /\.(?:pyi?|[cm]?[jt]sx?)$/.test(text);
    if (looksLikePath) {
        candidates.push(text);
    } else if (/^\.+[\w.]*$/.test(text)) {
        const up = /^\.+/.exec(text)?.[0].length ?? 1;
        const dir = fromFile.split('/').slice(0, -up).join('/');
        const rest = text.replace(/^\.+/, '').split('.').filter(Boolean).join('/');
        const base = [dir, rest].filter(Boolean).join('/');
        candidates.push(`${base}.py`, `${base}/__init__.py`);
    } else if (/^\w+(?:\.\w+)+$/.test(text)) {
        const base = text.split('.').join('/');
        candidates.push(`${base}.py`, `${base}/__init__.py`);
    } else if (text.includes('/')) {
        candidates.push(...['.js', '.ts', '.mjs', '.cjs', '.py', '/index.js', '/index.ts', '/__init__.py'].map(e => text + e));
    }
    const found = new Set<string>();
    for (const c of candidates) {
        const r = await facts.resolveFile(c);
        if (r.kind === 'many') {
            return { outcome: unsure(`\`${object}\` matches ${r.files.length} files: ${list(r.files)}`) };
        }
        if (r.kind === 'one') {
            found.add(r.file);
        }
    }
    if (found.size === 1) {
        return { file: [...found][0] };
    }
    return { outcome: found.size > 1 ? unsure(`\`${object}\` matches ${found.size} files: ${list([...found])}`)
        : unsure(`\`${object}\` is not a file of this repository (a package or a built-in module); Release 0 checks imports of repository files`) };
}

// ---------------------------------------------------------------------------------------------
// value_of

function writtenValues(s: ValueSite): string[] {
    const r = s.reading;
    switch (r.kind) {
        case 'literal': return [r.text];
        case 'chain': return [r.literal, r.text];
        case 'name': return r.resolved?.kind === 'literal' ? [r.resolved.literal, r.text] : [r.text];
        default: return [];
    }
}

async function checkValueOf(claim: ValueOfClaim, ctx: CheckContext): Promise<Outcome> {
    const parsed = parseName(claim.subject);
    if (!parsed) {
        return notAName(claim.subject);
    }
    const subject = parsed.qualifier && !['self', 'this', 'cls'].includes(parsed.qualifier) ? `${parsed.qualifier}.${parsed.name}` : parsed.name;
    const scope = claim.scope?.trim().replace(/\(\s*\)$/, '').replace(/\.prototype\./g, '.');
    const scopeIsPath = !!scope && (scope.includes('/') || /\.(?:pyi?|[cm]?[jt]sx?)$/.test(scope));
    // `Class.method` as a scope: the answerer narrows by one name, the class is compared below.
    const scopeSegments = scope && !scopeIsPath ? scope.split('.') : [];
    const answer = await ctx.value({ symbol: subject, ...(scope ? { scope: scopeIsPath ? scope : scopeSegments[scopeSegments.length - 1] } : {}) });
    const sites = answer.sites ?? [];
    if (sites.length === 0) {
        if (answer.result.status === 'not_indexed') {
            return abstain('not_indexed', 'the text search for the value could not run');
        }
        const lookup = await ctx.facts.unknownName(parsed.name);
        return abstain(lookup.verdict, lookup.verdict === 'cannot_determine' ? `no place in product code where \`${parsed.name}\` is set was found` : lookup.reason);
    }
    const evidence: ClaimEvidence[] = sites.map(s => ({
        kind: 'value', file: s.file, line: s.line, symbol: s.className && s.kind === 'class_constant' ? `${s.className}.${s.name}` : s.name,
        ...(givesValue(s) ? { value: writtenValues(s)[0] } : {}), precision: givesValue(s) ? 'precise' : 'heuristic', basis: s.kind
    }));
    if (answer.scopeUnmatched?.length) {
        return unsure(`no place where \`${parsed.name}\` is set is in ${list(answer.scopeUnmatched.map(s => `\`${s}\``))}`, evidence);
    }
    if (scopeIsPath) {
        const r = await ctx.facts.resolveFile(scope as string);
        if (r.kind !== 'one' || sites.some(s => s.file !== r.file)) {
            return unsure(`the places where \`${parsed.name}\` is set are not all in ${scope}`, evidence);
        }
    }
    if (scopeSegments.length > 1 && sites.some(s => ![s.className, s.container, s.file.split('/').pop()?.replace(/\.[^.]+$/, '')].includes(scopeSegments[scopeSegments.length - 2]))) {
        return unsure(`the places where \`${parsed.name}\` is set are not all in \`${scope}\``, evidence);
    }
    if (answer.searchTruncated) {
        return unsure('the text search for the value stopped early, so other places may set it', evidence);
    }
    const computed = sites.filter(s => !givesValue(s));
    if (computed.length > 0) {
        return unsure(`\`${parsed.name}\` is computed when the program runs at ${list(computed.map(at))}`, evidence);
    }
    const written = new Set(sites.map(s => writtenValues(s)[0]));
    if ([...written].some(a => [...written].some(b => compareValues(a, b) !== 'equal'))) {
        return unsure(`\`${parsed.name}\` is set to different values in ${sites.length} places and the claim does not say which: ${list(sites.map(s => `\`${writtenValues(s)[0]}\` (${at(s)})`))}`, evidence);
    }
    const compared = sites.map(s => {
        const all = writtenValues(s).map(v => compareValues(claim.value, v, s.name));
        return all.includes('equal') ? 'equal' : s.reading.kind === 'literal' || all[0] === 'different' ? all[0] : 'not_comparable';
    });
    if (compared.every(c => c === 'equal')) {
        return confirm(evidence);
    }
    if (compared.every(c => c === 'different')) {
        return contradict(`\`${parsed.name}\` is set to \`${writtenValues(sites[0])[0]}\` at ${list(sites.map(at))}.`, evidence);
    }
    const unit = compareWithUnit(claim.value, writtenValues(sites[0])[0], sites[0].name);
    if (unit?.verdict === 'unit_open') {
        return unsure(`the claimed \`${claim.value}\` equals \`${writtenValues(sites[0])[0]}\` (${at(sites[0])}) only if ${unit.condition}, and the code's name does not say so`, evidence);
    }
    return unsure(`the claimed value \`${claim.value}\` cannot be compared with \`${writtenValues(sites[0])[0]}\` (${at(sites[0])}) as code; write the value as the code does`, evidence);
}

// ---------------------------------------------------------------------------------------------
// count

const NOT_CALLS = new Set(['if', 'for', 'while', 'switch', 'catch', 'return', 'function', 'typeof', 'await', 'new', 'in', 'of', 'and', 'or', 'not', 'elif', 'with', 'assert',
    'yield', 'lambda', 'print', 'super', 'def', 'class', 'except', 'del', 'raise', 'throw', 'void', 'delete', 'is', 'else', 'do', 'case', 'import', 'require', 'from', 'async']);

async function checkCount(claim: CountClaim, ctx: CheckContext): Promise<Outcome> {
    const parsed = parseName(claim.subject);
    if (!parsed) {
        return notAName(claim.subject);
    }
    const place = await claimFile(ctx, claim.file);
    if ('outcome' in place) {
        return place.outcome;
    }
    if (claim.relation === 'definitions') {
        return countDefinitions(claim, parsed, place.file, ctx);
    }
    const subject = await ctx.facts.resolveCallable(parsed, { file: place.file });
    if (subject.kind !== 'one') {
        return notOne(claim.subject, subject);
    }
    return claim.relation === 'callers' ? countCallers(claim, subject.def, ctx) : countCallees(claim, subject.def, ctx);
}

async function countDefinitions(claim: CountClaim, parsed: ParsedName, file: string | undefined, ctx: CheckContext): Promise<Outcome> {
    const { defs, stale } = await definitionsNamed(ctx, parsed);
    const mine = defs.filter(d => !file || d.file === file);
    const evidence = mine.map(definitionEvidence);
    if (mine.length > claim.count) {
        return contradict(`\`${claim.subject}\` has ${mine.length} definitions: ${list(mine.map(d => at({ file: d.file, line: d.keywordLine })))}.`, evidence);
    }
    if (mine.length === 0) {
        const lookup = await ctx.facts.unknownName(parsed.name);
        return abstain(lookup.verdict, lookup.reason);
    }
    const o = await ctx.facts.occurrencesOf(parsed.name);
    const lines = new Set(mine.map(d => at({ file: d.file, line: d.keywordLine })));
    const extra = o.code.filter(h => (!file || h.file === file) && !lines.has(at(h)) && ctx.facts.definitionLikeLines(h.file, parsed.name).includes(h.line));
    if (stale > 0 || !o.complete || extra.length > 0) {
        return unsure(extra.length ? `the index has ${mine.length}, but other lines also look like definitions: ${list(extra.map(at))}` : 'the search for other definitions is not complete', evidence);
    }
    return mine.length === claim.count ? confirm(evidence)
        : unsure(`the index has ${mine.length} (${list([...lines])}), fewer than claimed; it may not hold every definition`, evidence);
}

async function countCallers(claim: CountClaim, callee: VerifiedDefinition, ctx: CheckContext): Promise<Outcome> {
    const { sites, complete, gap, callCount } = await callerList(ctx, callee);
    const precise = sites.filter(s => s.precision === 'precise');
    const evidence = callerEvidence(ctx, callee, sites);
    const named = list(precise.map(s => `\`${callerLabel(ctx, s)}\` (${at(s)})`));
    const units = precise.map(s => ctx.facts.enclosing(s.file, s.line));
    const outer = new Set(units.map(u => u.outer?.id).filter(Boolean)).size;
    const inner = new Set(units.map(u => u.inner?.id).filter(Boolean)).size;
    const sitesUnit = claim.unit === 'call_sites';
    const least = sitesUnit ? precise.length : outer;
    if (least > claim.count) {
        return contradict(`\`${callee.label}\` has at least ${least} ${sitesUnit ? 'direct call sites' : 'direct callers'} in product code: ${named}.`, evidence);
    }
    if (!complete) {
        return unsure(`the index resolved ${least}, but the list is not known to be complete: ${gap}`, evidence);
    }
    if (sitesUnit) {
        return callCount === claim.count && callCount > 0 ? confirm(evidence) : unsure(`the index resolved ${callCount} call site(s)${named ? `: ${named}` : ''}`, evidence);
    }
    if (units.some(u => !u.outer)) {
        return unsure(`some calls are in module-level code, which is not a function: ${named}`, evidence);
    }
    return outer === claim.count && inner === claim.count && outer > 0 ? confirm(evidence) : unsure(`the index resolved ${outer} calling function(s)${named ? `: ${named}` : ''}`, evidence);
}

async function countCallees(claim: CountClaim, caller: VerifiedDefinition, ctx: CheckContext): Promise<Outcome> {
    const calls = ctx.facts.callsFrom(caller);
    const precise = calls.filter(c => c.precision === 'precise');
    const evidence: ClaimEvidence[] = calls.map(c => ({ kind: c.precision === 'precise' ? 'call' : 'possible_call', file: caller.file, line: c.line, symbol: caller.label, target: c.callee.symbol, precision: c.precision, basis: c.basis }));
    const distinct = new Set(precise.map(c => c.callee.id)).size;
    const n = claim.unit === 'call_sites' ? precise.length : distinct;
    const named = list(precise.map(c => `\`${c.callee.symbol}\` (line ${c.line})`));
    if (n > claim.count) {
        return contradict(`\`${caller.label}\` calls at least ${n} ${claim.unit === 'call_sites' ? 'times into' : 'functions, methods or classes of'} this repository: ${named}.`, evidence);
    }
    const unresolved = ctx.facts.unresolvedFrom(caller);
    if (unresolved.length > 0 || precise.length < calls.length) {
        return unsure(`the index resolved ${n}, but ${unresolved.length + calls.length - precise.length} more call(s) in \`${caller.label}\` were not resolved or only matched by name`, evidence);
    }
    // A call whose name is defined somewhere in the repository but has no edge is not accounted for.
    const lines = ctx.facts.text(caller.file)?.lines ?? [];
    for (let i = caller.keywordLine + 1; i <= (caller.endLine ?? caller.line); i++) {
        for (const m of (lines[i - 1] ?? '').matchAll(/([A-Za-z_$][\w$]*)\s*(?:\?\.)?\(/g)) {
            if (NOT_CALLS.has(m[1]) || precise.some(c => c.line === i && c.callee.symbol === m[1])) {
                continue;
            }
            const known = ctx.facts.definitionsOf(m[1]);
            if (known.verified.length + known.stale.length > 0 || ctx.facts.definitionLikeLines(caller.file, m[1]).length > 0) {
                return unsure(`the index resolved ${n}, but \`${m[1]}\` at ${caller.file}:${i} may also be a call into this repository`, evidence);
            }
        }
    }
    return n === claim.count && n > 0 && claim.unit !== 'call_sites' ? confirm(evidence) : unsure(`the index resolved ${n}${named ? `: ${named}` : ''}`, evidence);
}

// ---------------------------------------------------------------------------------------------
// changed

const UNIT_KINDS = new Set(['unit_added', 'unit_removed', 'signature_changed', 'body_changed', 'moved']);

function changeEvidence(f: ChangeFact): ClaimEvidence {
    return { kind: 'change', file: f.file, ...(f.line ? { line: f.line } : {}), symbol: f.unitSymbol ?? f.symbol, value: f.kind, precision: 'precise', basis: 'git_diff' };
}

async function checkChanged(claim: ChangedClaim, ctx: CheckContext): Promise<Outcome> {
    if (claim.head !== undefined && claim.head !== 'HEAD') {
        const [named, head] = [await ctx.headSha(claim.head), await ctx.headSha('HEAD')];
        if (!named || named !== head) {
            return unsure(`the claim is about a range ending at ${claim.head}, and Release 0 checks only ranges that end at the current HEAD`);
        }
    }
    const range = await ctx.changes(claim.base);
    if ('error' in range) {
        return unsure(range.error);
    }
    const { briefing } = range;
    const facts = briefing.groups.flatMap(g => g.facts);
    const touched = new Set([...facts.flatMap(f => [f.file, f.oldFile]), ...briefing.otherFiles.flatMap(f => [f.file, f.oldFile]), ...briefing.coverage.fileLevelOnly.map(f => f.file)].filter((f): f is string => !!f));
    const allListed = briefing.omitted.files === 0;
    const span = `between ${claim.base} and HEAD`;
    const changed = (what: string, evidence: ClaimEvidence[]) => claim.negated
        ? contradict(`${what} changed ${span}: ${list(evidence.map(e => `${e.value} (${e.line ? at({ file: e.file, line: e.line }) : e.file})`))}.`, evidence) : confirm(evidence);
    const unchanged = (what: string, files: string[]) => {
        const evidence: ClaimEvidence[] = files.map(f => ({ kind: 'file', file: f, precision: 'precise', basis: 'git_diff_unchanged' }));
        return claim.negated ? confirm(evidence) : contradict(`${what} did not change ${span}: ${list(files)} is the same in both.`, evidence);
    };

    if (/\//.test(claim.subject) || /\.(?:pyi?|[cm]?[jt]sx?|json|md|rst|toml|cfg|ya?ml|txt)$/.test(claim.subject)) {
        const r = await ctx.facts.resolveFile(claim.subject);
        const gone = [...touched].filter(f => f === claim.subject || f.endsWith(`/${claim.subject}`));
        const file = r.kind === 'one' ? r.file : r.kind === 'none' && gone.length === 1 ? gone[0] : undefined;
        if (!file) {
            return r.kind === 'many' ? unsure(`the path ${claim.subject} matches ${r.files.length} files: ${list(r.files)}`) : abstain('not_found', `there is no file ${claim.subject} in the working tree or in the range`);
        }
        if (!isProductFile(file)) {
            return unsure(`${file} is not product code (tests, documentation or configuration), which Release 0 does not check`);
        }
        if (touched.has(file)) {
            const own = facts.filter(f => f.file === file || f.oldFile === file).map(changeEvidence);
            return changed(file, own.length ? own : [{ kind: 'change', file, value: 'file changed', precision: 'precise', basis: 'git_diff' }]);
        }
        return allListed ? unchanged(file, [file]) : unsure('the range has too many changed files to list them all');
    }

    const parsed = parseName(claim.subject);
    if (!parsed) {
        return notAName(claim.subject);
    }
    const place = await claimFile(ctx, claim.file);
    if ('outcome' in place) {
        return place.outcome;
    }
    const { defs: all } = await definitionsNamed(ctx, parsed);
    const callable = all.filter(d => d.kind !== 'constant');
    const defs = (callable.length ? callable : all).filter(d => !place.file || d.file === place.file);
    const places = defs.map(d => ({ file: d.file, line: d.keywordLine }));
    if (!place.file) {
        // A type declaration of the name, or of its class, is a second thing the claim may mean.
        places.push(...(await ctx.facts.declarationsOf(parsed.qualifier ?? parsed.name)).filter(p => !places.some(q => at(q) === at(p))));
    }
    if (places.length > 1) {
        return several(claim.subject, places);
    }
    const label = defs[0]?.label ?? claim.subject.replace(/\(\s*\)$/, '');
    const names = (s: string | undefined) => s !== undefined && (s === label || s.startsWith(`${label}.`));
    const own = facts.filter(f => (!defs[0] || f.file === defs[0].file) && isProductFile(f.file)
        && !(f.kind === 'moved' && !f.oldSymbol) // the text is the same in another file
        && (UNIT_KINDS.has(f.kind) ? names(f.symbol) || names(f.oldSymbol) : names(f.unitSymbol)));
    if (own.length > 0 && (defs.length === 1 || new Set(own.map(f => `${f.file}|${f.unitSymbol ?? f.symbol}`)).size === 1)) {
        return changed(`\`${label}\``, own.map(changeEvidence));
    }
    if (defs.length === 0) {
        const lookup = await ctx.facts.unknownName(parsed.name);
        return abstain(lookup.verdict, lookup.reason);
    }
    if (touched.has(defs[0].file)) {
        return unsure(`${defs[0].file} changed ${span}, but no change was attributed to \`${label}\` itself`, [definitionEvidence(defs[0])]);
    }
    return allListed ? unchanged(`\`${label}\``, [defs[0].file]) : unsure('the range has too many changed files to list them all');
}

export function runTypeChecker(claim: CodeClaim, ctx: CheckContext): Promise<Outcome> {
    switch (claim.type) {
        case 'exists': return checkExists(claim, ctx);
        case 'defined_in': return checkDefinedIn(claim, ctx);
        case 'calls': return checkCalls(claim, ctx);
        case 'called_by': return checkCalledBy(claim, ctx);
        case 'imports': return checkImports(claim, ctx);
        case 'value_of': return checkValueOf(claim, ctx);
        case 'count': return checkCount(claim, ctx);
        case 'changed': return checkChanged(claim, ctx);
    }
}
