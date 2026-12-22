// Independent JS/TS facts via the TypeScript compiler API. Usage: node jsfacts.js <repo_dir> <out.json>
const ts=require('C:/Projects/RepoGuide/node_modules/typescript');const fs=require('fs'),path=require('path'),{execFileSync}=require('child_process');
const [root,out]=process.argv.slice(2);
const files=execFileSync('git',['ls-files','*.js','*.mjs','*.cjs','*.ts','*.jsx','*.tsx'],{cwd:root}).toString().split('\n').filter(Boolean);
const res={};
for(const f of files){let src;try{src=fs.readFileSync(path.join(root,f),'utf8');}catch{continue;}
 const sf=ts.createSourceFile(f,src,ts.ScriptTarget.Latest,true,f.endsWith('.ts')?ts.ScriptKind.TS:ts.ScriptKind.JS);
 const L=n=>sf.getLineAndCharacterOfPosition(n.getStart(sf)).line+1, E=n=>sf.getLineAndCharacterOfPosition(n.getEnd()).line+1;
 const defs=[],calls=[],assigns=[],imports=[],names=[];const stack=[];
 const txt=n=>n?n.getText(sf):null; const nm=n=>n&&(ts.isIdentifier(n)||ts.isPrivateIdentifier(n)||ts.isStringLiteral(n))?n.text:(n?txt(n):null);
 const scope=()=>stack.map(s=>s.qual).filter(Boolean);
 const cls=()=>{for(let i=stack.length-1;i>=0;i--) if(stack[i].kind==='class') return stack[i].name; return null;};
 function def(node,name,kind,qual){defs.push({name,qual,kind,cls:kind==='method'?cls():null,line:L(node),end:E(node)});}
 function visit(node){let pushed=null;
  if(ts.isFunctionDeclaration(node)&&node.name){def(node,node.name.text,'function',node.name.text);pushed={qual:node.name.text,kind:'function'};}
  else if(ts.isClassDeclaration(node)||ts.isClassExpression(node)){const n=node.name?node.name.text:(node.parent&&ts.isVariableDeclaration(node.parent)?nm(node.parent.name):null);if(n){def(node,n,'class',n);}pushed={qual:n,kind:'class',name:n};}
  else if((ts.isMethodDeclaration(node)||ts.isGetAccessor(node)||ts.isSetAccessor(node)||ts.isConstructorDeclaration(node))){const n=ts.isConstructorDeclaration(node)?'constructor':nm(node.name);const c=cls();
    if(c&&(ts.isClassDeclaration(node.parent)||ts.isClassExpression(node.parent))){def(node,n,'method',c+'.'+n);pushed={qual:c+'.'+n,kind:'function'};}
    else {def(node,n,'object_method',n);pushed={qual:n,kind:'function'};}}
  else if((ts.isFunctionExpression(node)||ts.isArrowFunction(node))){const p=node.parent;let n=null,q=null,kind='function';
    if(ts.isVariableDeclaration(p)&&ts.isIdentifier(p.name)){n=p.name.text;q=n;}
    else if(ts.isPropertyAssignment(p)){n=nm(p.name);q=n;kind='object_method';}
    else if(ts.isBinaryExpression(p)&&p.operatorToken.kind===ts.SyntaxKind.EqualsToken&&p.right===node){const l=txt(p.left);const m=/^(\w+)\.prototype\.(\w+)$/.exec(l);if(m){n=m[2];q=m[1]+'.'+m[2];kind='method';}else{n=l.split('.').pop();q=l.replace(/^(module\.)?exports\./,'');}}
    else if(node.name){n=node.name.text;q=n;}
    if(n){def(node,n,kind,q);} pushed={qual:q,kind:'function',anon:!n};}
  if(ts.isCallExpression(node)||ts.isNewExpression(node)){calls.push({callee:txt(node.expression),isNew:ts.isNewExpression(node),line:L(node),scope:scope()});
    if(ts.isCallExpression(node)&&ts.isIdentifier(node.expression)&&node.expression.text==='require'&&node.arguments[0]&&ts.isStringLiteral(node.arguments[0])){let p=node.parent,ns=[];
      if(ts.isVariableDeclaration(p)){ns=ts.isObjectBindingPattern(p.name)?p.name.elements.map(e=>nm(e.propertyName||e.name)):[nm(p.name)];}
      else if(ts.isPropertyAccessExpression(p)){ns=[p.name.text];}
      imports.push({module:node.arguments[0].text,names:ns,line:L(node)});}}
  if(ts.isImportDeclaration(node)){const c=node.importClause;const ns=[];if(c){if(c.name)ns.push(c.name.text);if(c.namedBindings){if(ts.isNamedImports(c.namedBindings))c.namedBindings.elements.forEach(e=>ns.push(nm(e.propertyName||e.name)));else ns.push('*');}}imports.push({module:node.moduleSpecifier.text,names:ns,line:L(node)});}
  if(ts.isExportDeclaration(node)&&node.moduleSpecifier){imports.push({module:node.moduleSpecifier.text,names:node.exportClause&&ts.isNamedExports(node.exportClause)?node.exportClause.elements.map(e=>nm(e.propertyName||e.name)):['*'],line:L(node),reexport:true});}
  if(ts.isVariableDeclaration(node)&&node.initializer&&ts.isIdentifier(node.name))assigns.push({target:node.name.text,value:txt(node.initializer),line:L(node),scope:scope()});
  if(ts.isBinaryExpression(node)&&node.operatorToken.kind===ts.SyntaxKind.EqualsToken)assigns.push({target:txt(node.left),value:txt(node.right),line:L(node),scope:scope()});
  if(ts.isPropertyAssignment(node))assigns.push({target:nm(node.name),value:txt(node.initializer),line:L(node),scope:scope(),prop:true});
  if(ts.isPropertyDeclaration(node)&&node.initializer)assigns.push({target:nm(node.name),value:txt(node.initializer),line:L(node),scope:scope(),field:true});
  if(ts.isParameter(node)&&node.initializer)assigns.push({target:txt(node.name),value:txt(node.initializer),line:L(node),scope:scope(),param:true});
  if(ts.isBindingElement(node)&&node.initializer)assigns.push({target:nm(node.name),value:txt(node.initializer),line:L(node),scope:scope(),param:true});
  if(ts.isIdentifier(node))names.push({name:node.text,line:L(node),scope:scope()});
  if(pushed)stack.push(pushed);ts.forEachChild(node,visit);if(pushed)stack.pop();}
 visit(sf);res[f]={defs,calls,assigns,imports,names};}
fs.writeFileSync(out,JSON.stringify(res));console.log(files.length);
