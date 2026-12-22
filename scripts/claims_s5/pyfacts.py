# Independent Python facts (stdlib ast) for labelling. Usage: python -I pyfacts.py <repo_dir> <out.json>
import ast, json, subprocess, sys
root, out = sys.argv[1], sys.argv[2]
files = [f for f in subprocess.check_output(['git','ls-files','*.py'], cwd=root, text=True).splitlines()]
res = {}
def callee_text(n):
    f = n.func
    try: return ast.unparse(f)
    except Exception: return '?'
class V(ast.NodeVisitor):
    def __init__(s, src): s.src=src; s.stack=[]; s.defs=[]; s.calls=[]; s.assigns=[]; s.imports=[]; s.names=[]
    def scope(s): return '.'.join(x[0] for x in s.stack)
    def _def(s, node, kind):
        cls = s.stack[-1][0] if s.stack and s.stack[-1][1]=='class' else None
        k = kind if not (kind=='function' and cls) else 'method'
        s.defs.append(dict(name=node.name, qual=(s.scope()+'.' if s.stack else '')+node.name, kind=k, cls=cls, line=node.lineno, end=node.end_lineno, decl_line=node.lineno))
        s.stack.append((node.name, 'class' if kind=='class' else 'function')); s.generic_visit(node); s.stack.pop()
    def visit_FunctionDef(s,n): s._def(n,'function')
    visit_AsyncFunctionDef = visit_FunctionDef
    def visit_ClassDef(s,n): s._def(n,'class')
    def visit_Call(s,n):
        s.calls.append(dict(callee=callee_text(n), line=n.lineno, scope=s.scope())); s.generic_visit(n)
    def _asg(s, targets, value, line, annotated=False):
        for t in targets:
            for tt in (t.elts if isinstance(t,(ast.Tuple,ast.List)) else [t]):
                try: name = ast.unparse(tt)
                except Exception: continue
                try: v = ast.get_source_segment(s.src, value) if value is not None else None
                except Exception: v=None
                s.assigns.append(dict(target=name, value=v, line=line, scope=s.scope()))
    def visit_Assign(s,n): s._asg(n.targets, n.value, n.lineno); s.generic_visit(n)
    def visit_AnnAssign(s,n): s._asg([n.target], n.value, n.lineno); s.generic_visit(n)
    def visit_arguments(s,a):
        pos = a.posonlyargs + a.args
        for arg, d in zip(pos[len(pos)-len(a.defaults):], a.defaults):
            s.assigns.append(dict(target=arg.arg, value=ast.get_source_segment(s.src,d), line=d.lineno, scope=s.scope(), param=True))
        for arg, d in zip(a.kwonlyargs, a.kw_defaults):
            if d is not None: s.assigns.append(dict(target=arg.arg, value=ast.get_source_segment(s.src,d), line=d.lineno, scope=s.scope(), param=True))
        s.generic_visit(a)
    def visit_Import(s,n):
        for a in n.names: s.imports.append(dict(module=a.name, names=[a.asname or a.name], level=0, line=n.lineno))
    def visit_ImportFrom(s,n):
        s.imports.append(dict(module=n.module or '', names=[a.name for a in n.names], level=n.level, line=n.lineno))
    def visit_Name(s,n): s.names.append(dict(name=n.id, line=n.lineno, scope=s.scope(), ctx=type(n.ctx).__name__))
    def visit_Attribute(s,n): s.names.append(dict(name=n.attr, line=n.lineno, scope=s.scope(), ctx=type(n.ctx).__name__, attr=True)); s.generic_visit(n)
for f in files:
    try:
        src = open(f'{root}/{f}', encoding='utf-8').read(); tree = ast.parse(src)
    except Exception as e:
        res[f] = dict(error=str(e)); continue
    v = V(src); v.visit(tree)
    res[f] = dict(defs=v.defs, calls=v.calls, assigns=v.assigns, imports=v.imports, names=v.names)
json.dump(res, open(out,'w'))
print(len(files), sum(1 for x in res.values() if 'error' in x))
