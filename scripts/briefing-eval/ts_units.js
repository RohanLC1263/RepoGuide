/**
 * Ground-truth unit spans for TypeScript/JavaScript, for the S4 briefing evaluation (T-020).
 * Uses the TypeScript compiler API, deliberately NOT RepoGuide's tree-sitter extractor, so the
 * ground truth is derived independently of the code under test. Unit definition: see
 * eval_data/benchmark_fr/briefing_S4_prereg.md, "What counts as a unit".
 *
 * stdin: JSON [{ path, text }]; stdout: JSON [{ path, units: [{ name, kind, start, end, signature, ownText }] }]
 */
const ts = require('typescript');

function scriptKind(p) {
    if (p.endsWith('.tsx')) return ts.ScriptKind.TSX;
    if (p.endsWith('.ts')) return ts.ScriptKind.TS;
    if (p.endsWith('.jsx')) return ts.ScriptKind.JSX;
    return ts.ScriptKind.JS;
}

function isFunctionLike(node) {
    return node && (ts.isArrowFunction(node) || ts.isFunctionExpression(node));
}

function isRequireOrImport(node) {
    while (node && (ts.isAwaitExpression(node) || ts.isParenthesizedExpression(node))) node = node.expression;
    if (!node) return false;
    if (ts.isCallExpression(node)) {
        const callee = node.expression;
        if (callee.kind === ts.SyntaxKind.ImportKeyword) return true;
        if (ts.isIdentifier(callee) && callee.text === 'require') return true;
        // require('x').y(...) / require('x')(...)
        if (ts.isCallExpression(callee) || ts.isPropertyAccessExpression(callee)) return isRequireOrImport(callee.expression ?? callee);
    }
    if (ts.isPropertyAccessExpression(node)) return isRequireOrImport(node.expression);
    return false;
}

function bindingNames(name) {
    if (ts.isIdentifier(name)) return [name.text];
    const out = [];
    for (const el of name.elements) {
        if (ts.isOmittedExpression(el)) continue;
        out.push(...bindingNames(el.name));
    }
    return out;
}

function memberName(m, sf) {
    if (ts.isConstructorDeclaration(m)) return 'constructor';
    if (!m.name) return undefined;
    if (ts.isIdentifier(m.name) || ts.isPrivateIdentifier(m.name) || ts.isStringLiteral(m.name) || ts.isNumericLiteral(m.name)) return m.name.text;
    return m.name.getText(sf);
}

function unitsFor(path, text) {
    const sf = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, scriptKind(path));
    const line = pos => sf.getLineAndCharacterOfPosition(pos).line + 1;
    const units = [];
    const add = (name, kind, node, signature, parent) => {
        const u = { name, kind, start: line(node.getStart(sf)), end: line(node.end), signature: signature ?? '', parent, children: [] };
        units.push(u);
        return u;
    };
    const sig = fn => {
        if (!fn) return '';
        const params = (fn.parameters || []).map(p => p.getText(sf)).join(', ');
        const ret = fn.type ? fn.type.getText(sf) : '';
        const asyncMod = (ts.getModifiers?.(fn) || []).some(m => m.kind === ts.SyntaxKind.AsyncKeyword) ? 'async ' : '';
        return `${asyncMod}(${params})${ret ? ': ' + ret : ''}`.replace(/\s+/g, ' ');
    };
    const objectMembers = (obj, owner, parentUnit) => {
        for (const p of obj.properties) {
            if (ts.isMethodDeclaration(p) || ts.isGetAccessor(p) || ts.isSetAccessor(p)) {
                parentUnit.children.push(add(`${owner}.${memberName(p, sf)}`, 'method', p, sig(p), owner));
            } else if (ts.isPropertyAssignment(p) && isFunctionLike(p.initializer)) {
                parentUnit.children.push(add(`${owner}.${memberName(p, sf)}`, 'method', p, sig(p.initializer), owner));
            }
        }
    };
    for (const st of sf.statements) {
        if (ts.isFunctionDeclaration(st)) {
            add(st.name ? st.name.text : 'default', 'function', st, sig(st));
        } else if (ts.isClassDeclaration(st)) {
            const cname = st.name ? st.name.text : 'default';
            const heritage = (st.heritageClauses || []).map(h => h.getText(sf)).join(' ');
            const cu = add(cname, 'class', st, heritage);
            for (const m of st.members) {
                const isMethod = ts.isMethodDeclaration(m) || ts.isConstructorDeclaration(m) || ts.isGetAccessor(m) || ts.isSetAccessor(m);
                const isFnProp = ts.isPropertyDeclaration(m) && isFunctionLike(m.initializer);
                if (isMethod || isFnProp) {
                    cu.children.push(add(`${cname}.${memberName(m, sf)}`, 'method', m, sig(isFnProp ? m.initializer : m), cname));
                }
            }
        } else if (ts.isInterfaceDeclaration(st) || ts.isTypeAliasDeclaration(st) || ts.isEnumDeclaration(st)) {
            add(st.name.text, 'type', st);
        } else if (ts.isVariableStatement(st)) {
            const decls = st.declarationList.declarations;
            for (const d of decls) {
                if (d.initializer && isRequireOrImport(d.initializer)) continue;
                const span = decls.length === 1 ? st : d;
                const names = bindingNames(d.name);
                if (ts.isIdentifier(d.name) && isFunctionLike(d.initializer)) {
                    add(d.name.text, 'function', span, sig(d.initializer));
                } else if (ts.isIdentifier(d.name) && d.initializer && ts.isObjectLiteralExpression(d.initializer)) {
                    const vu = add(d.name.text, 'value', span);
                    objectMembers(d.initializer, d.name.text, vu);
                } else {
                    for (const n of names) add(n, 'value', span);
                }
            }
        } else if (ts.isExpressionStatement(st) && ts.isBinaryExpression(st.expression) &&
                   st.expression.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
                   ts.isPropertyAccessExpression(st.expression.left)) {
            const left = st.expression.left;
            const right = st.expression.right;
            const target = left.getText(sf);
            if (target === 'module.exports') continue;
            const exportMatch = /^(?:module\.)?exports\.([A-Za-z_$][\w$]*)$/.exec(target);
            if (exportMatch) {
                add(exportMatch[1], isFunctionLike(right) ? 'function' : 'value', st, isFunctionLike(right) ? sig(right) : '');
                continue;
            }
            if (!isFunctionLike(right)) continue;
            const owner = left.expression.getText(sf).replace(/\.prototype$/, '');
            add(`${owner}.${left.name.text}`, 'method', st, sig(right), owner);
        }
    }
    const lines = text.split(/\r?\n/);
    for (const u of units) {
        const childLines = new Set();
        for (const c of u.children) for (let l = c.start; l <= c.end; l++) childLines.add(l);
        const own = [];
        for (let l = u.start; l <= u.end; l++) {
            if (childLines.has(l)) continue;
            const t = (lines[l - 1] ?? '').replace(/\s+$/, '');
            if (t.length > 0) own.push(t);
        }
        u.ownText = own.join('\n');
        u.children = u.children.map(c => c.name);
    }
    return units;
}

let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', d => { input += d; });
process.stdin.on('end', () => {
    const files = JSON.parse(input);
    process.stdout.write(JSON.stringify(files.map(f => ({ path: f.path, units: unitsFor(f.path, f.text) }))));
});
