// T-026 §2.1 primary-label aid. Independent of RepoGuide: Python ast / TypeScript-API facts + git. Usage: node label.js <S>
const fs=require('fs'),path=require('path'),{execFileSync}=require('child_process');
const S=process.argv[2];
const ALL=JSON.parse(fs.readFileSync(S+'/claims_all.json'));
const dirOf={requests:'requests',tinydb:'tinydb',diskcache:'python-diskcache',ws:'ws',axios:'axios'};
const EXCL_DIR=/(^|\/)(test|tests|__tests__|spec|specs|doc|docs|example|examples|bench|benchmark|benchmarks|node_modules|vendor|dist|build)\//;
const EXCL_FILE=/(^|\/)(test_[^\/]*\.py|[^\/]*_test\.[^\/]+|[^\/]*\.test\.[^\/]+|[^\/]*\.spec\.[^\/]+|conftest\.py|[^\/]*\.min\.js)$/;
const isCode=f=>/\.(py|js|jsx|mjs|cjs|ts|tsx|mts|cts)$/.test(f);
const isProduct=f=>isCode(f)&&!/\.d\.ts$/.test(f)&&!EXCL_DIR.test(f)&&!EXCL_FILE.test(f);
const F={};for(const r in dirOf)F[r]=JSON.parse(fs.readFileSync(S+'/facts/'+dirOf[r]+'.json'));
const git=(repo,args)=>execFileSync('git',args,{cwd:path.join(S,'plain',dirOf[repo]),maxBuffer:64<<20}).toString();
const lsCache={};const allFiles=repo=>lsCache[repo]||(lsCache[repo]=git(repo,['ls-files']).split('\n').filter(Boolean));
const src={};const lines=(repo,f)=>{const k=repo+f;if(!src[k]){try{src[k]=fs.readFileSync(path.join(S,'plain',dirOf[repo],f),'utf8').split('\n')}catch{src[k]=[]}}return src[k];};
// ---- names
function normName(n){let s=String(n).trim().replace(/^`|`$/g,'').replace(/\(.*\)$/,'').replace(/^new\s+/,'').replace(/\.prototype\./g,'.').replace(/#/g,'.').replace(/^(self|this|cls)\./,'');return s;}
const lastOf=n=>normName(n).split('.').pop();
function resolveFile(repo,f){if(!f)return [];const t=String(f).replace(/\\/g,'/').replace(/^\.\//,'').replace(/:\d+$/,'');const all=allFiles(repo);
 const ex=all.filter(x=>x===t);if(ex.length)return ex;return all.filter(x=>x.endsWith('/'+t));}
function defsOf(repo,{prodOnly=true}={}){const out=[];for(const [f,v] of Object.entries(F[repo])){if(v.error||!isCode(f)||/\.d\.ts$/.test(f))continue;if(prodOnly&&!isProduct(f))continue;for(const d of v.defs)out.push({...d,file:f});}return out;}
const DEFCACHE={};const defsAll=(repo,p)=>DEFCACHE[repo+p]||(DEFCACHE[repo+p]=defsOf(repo,{prodOnly:p}));
function resolveDefs(repo,name,file,{prodOnly=true}={}){const n=normName(name);const segs=n.split('.');const last=segs.pop();const qual=segs.pop();
 let ds=defsAll(repo,prodOnly).filter(d=>d.name===last&&d.kind!=='object_method'||d.name===last&&!ds0(repo,last,prodOnly));
 if(qual){const q=ds.filter(d=>d.cls===qual||(d.qual||'').split('.').slice(-2,-1)[0]===qual||path.basename(d.file).replace(/\.\w+$/,'')===qual);if(q.length)ds=q;else ds=ds.filter(d=>!d.cls);}
 if(file){const fs2=resolveFile(repo,file);const inF=ds.filter(d=>fs2.includes(d.file));if(inF.length)ds=inF;}
 return ds;}
function ds0(repo,last,p){return defsAll(repo,p).some(d=>d.name===last&&d.kind!=='object_method');}
// calls within a def's line range
function callsIn(repo,d){return (F[repo][d.file].calls||[]).filter(c=>c.line>=d.line&&c.line<=d.end);}
function calleeLast(t){let s=String(t).replace(/\s+/g,'').replace(/\?\./g,'.');const p=s.split('.');let l=p.pop();if(['call','apply'].includes(l)&&p.length)l=p.pop();return {last:l,recv:p.join('.'),text:s};}
function innermost(repo,file,line){let best=null;for(const d of F[repo][file].defs)if(d.line<=line&&line<=d.end&&d.kind!=='class'&&(!best||d.end-d.line<best.end-best.line))best=d;
 if(!best)for(const d of F[repo][file].defs)if(d.line<=line&&line<=d.end&&(!best||d.end-d.line<best.end-best.line))best=d;return best;}
// receiver plausibility for callee def given caller def
function recvKind(recv,calleeDef,callerDef){if(recv===''){return calleeDef.cls?'unknown':'precise';}
 if(/^(self|this|cls|super\(\)|super)$/.test(recv))return calleeDef.cls&&callerDef&&(callerDef.cls===calleeDef.cls||callerDef.qual.startsWith(calleeDef.cls+'.'))?'precise':'unknown';
 const r=recv.split('.').pop();if(calleeDef.cls&&r===calleeDef.cls)return 'precise';
 if(!calleeDef.cls&&path.basename(calleeDef.file).replace(/\.\w+$/,'')===r)return 'precise';return 'unknown';}
// name occurrences not as call (passed as value)
function passedAsValue(repo,name){const last=lastOf(name);const hits=[];
 for(const f of allFiles(repo).filter(isProduct)){const v=F[repo][f];if(!v||v.error)continue;const py=/\.py$/.test(f);
  const byLine={};const add=(l,k)=>{byLine[l]=byLine[l]||{ref:0,call:0,def:0,imp:0};byLine[l][k]++;};
  for(const n of v.names)if(n.name===last&&(!py||n.ctx==='Load'))add(n.line,'ref');
  for(const c of v.calls){const k=calleeLast(c.callee);if(k.last===last){add(c.line,'call');if(!py){/* identifier also counted for receiver-less and member calls */}}}
  for(const d of v.defs)if(d.name===last)add(d.line,'def');
  for(const i of v.imports)if((i.names||[]).includes(last))add(i.line,'imp');
  if(!py)for(const a of v.assigns)if(normName(a.target)===last||String(a.target).endsWith('.'+last)||a.target===last)add(a.line,'def');
  for(const [l,c] of Object.entries(byLine)){const extra=c.ref-c.call-c.def-c.imp;if(extra>0){const t=lines(repo,f)[l-1]||'';if(/^\s*(#|\/\/|\*)/.test(t))continue;hits.push(f+':'+l+': '+t.trim().slice(0,100));}}}
 return hits;}
// ---- per-type truth
function R(truth,checkable,evidence,review){return {truth,checkable,evidence,review:review||null};}
function labelCalls(c,repo,callerName,calleeName,callerFile,negated){
 const callers=resolveDefs(repo,callerName,callerFile,{prodOnly:false});
 const asFile=resolveFile(repo,callerName);
 if(!callers.length&&asFile.length===1){const f=asFile[0];const cl=lastOf(calleeName);const cs=(F[repo][f].calls||[]).map(x=>({...x,...calleeLast(x.callee)})).filter(x=>x.last===cl);let truth=cs.length>0;if(negated)truth=!truth;
   const ce=resolveDefs(repo,calleeName,null,{prodOnly:true});return R(truth,isProduct(f)&&ce.length===1?'yes':'no','file caller '+f+': '+cs.map(x=>x.text+'@'+x.line).join(',')+(ce.length!==1?' [callee has '+ce.length+' product defs]':''),null);}
 if(!callers.length) return R(null,null,'caller '+callerName+' has no definition in the repo','caller not defined');
 const calleeDefs=resolveDefs(repo,calleeName,null,{prodOnly:false});const cl=lastOf(calleeName);
 const per=callers.map(d=>{const cs=callsIn(repo,d).map(x=>({...x,...calleeLast(x.callee)})).filter(x=>x.last===cl);
   if(!cs.length){const body=lines(repo,d.file).slice(d.line-1,d.end).join('\n');const nameIn=new RegExp('(?<![\\w$])'+cl.replace(/\$/g,'\\$')+'(?![\\w$])').test(body.split('\n').slice(1).join('\n'));return {d,v:false,how:nameIn?'name in body, not called':'no call',sure:!nameIn};}
   const kinds=cs.map(x=>calleeDefs.length?Math.max(...calleeDefs.map(cd=>recvKind(x.recv,cd,d)==='precise'?1:0)):0);
   const sure=kinds.some(k=>k===1);return {d,v:true,how:cs.map(x=>x.text+'@'+x.line).join(','),sure:sure||(!calleeDefs.length?false:false)};});
 let truth=per.some(p=>p.v);if(negated)truth=!truth;
 const agree=per.every(p=>p.v===per[0].v);const sure=agree&&per.every(p=>p.sure);
 const ev=per.map(p=>`${p.d.file}:${p.d.line} ${p.d.qual}: ${p.how}`).join(' | ');
 // checkable
 const prodCallers=callers.filter(d=>isProduct(d.file));let ck='yes',why=[];
 if(callers.length!==1){ck='no';why.push('caller has '+callers.length+' defs');}
 if(!prodCallers.length){ck='no';why.push('caller in test/other');}
 const ce=calleeDefs.filter(d=>isProduct(d.file));if(ce.length!==1){ck='no';why.push('callee has '+ce.length+' product defs');}
 return R(truth,ck,ev+(why.length?' ['+why.join('; ')+']':''),sure?null:'calls: '+(agree?'receiver/name uncertain':'definitions disagree'));}
function callersOf(repo,calleeName,calleeFile){const cds=resolveDefs(repo,calleeName,calleeFile,{prodOnly:true});const cl=lastOf(calleeName);const sites=[];let unsure=false;
 for(const f of allFiles(repo).filter(isProduct)){const v=F[repo][f];if(!v||v.error)continue;for(const x of v.calls){const k=calleeLast(x.callee);if(k.last!==cl)continue;const inn=innermost(repo,f,x.line);
  const pk=cds.length?Math.max(...cds.map(cd=>recvKind(k.recv,cd,inn)==='precise'?1:0)):0;if(!pk)unsure=true;sites.push({file:f,line:x.line,caller:inn?inn.qual:'<module '+f+'>',text:k.text,precise:!!pk});}}
 return {cds,sites,unsure};}
function labelCalledBy(c,repo){const k=c.claim;
 if(k.only){const {cds,sites,unsure}=callersOf(repo,k.subject,k.file);const callerSet=[...new Set(sites.map(s=>s.caller))];const obj=normName(k.object);
  const match=callerSet.filter(q=>q===obj||q.endsWith('.'+lastOf(obj))&&(!obj.includes('.')||q.endsWith(obj))||lastOf(q)===lastOf(obj));
  let truth=callerSet.length>0&&match.length===callerSet.length;if(k.negated)truth=!truth;
  const pv=passedAsValue(repo,k.subject);let ck=cds.length===1&&pv.length===0?'yes':'no';
  return R(truth,ck,`callers of ${k.subject}: ${callerSet.join(', ')||'none'} (${sites.length} sites)${pv.length?' [passed as value: '+pv.slice(0,3).join(' ; ')+']':''}${cds.length!==1?' ['+cds.length+' defs]':''}`,unsure||cds.length!==1?'only: receivers uncertain or ambiguous callee':null);}
 const r=labelCalls(c,repo,k.object,k.subject,null,k.negated);
 if(k.file){const cds=resolveDefs(repo,k.subject,k.file);if(cds.length===1&&r.checkable==='no'&&/callee has/.test(r.evidence)&&!/caller has|caller in/.test(r.evidence))r.checkable='yes';}
 if(k.negated&&r.checkable==='yes'){const pv=passedAsValue(repo,k.subject);if(pv.length){r.checkable='no';r.evidence+=' [passed as value]';}}
 return r;}
function labelDefinedIn(c,repo){const k=c.claim;const files=resolveFile(repo,k.file);if(!files.length)return R(false,'no','file '+k.file+' not in repo','file missing');
 const n=normName(k.subject);const last=n.split('.').pop();let ds=resolveDefs(repo,k.subject,null,{prodOnly:false}).filter(d=>files.includes(d.file));
 const asg=[];for(const f of files){for(const a of F[repo][f].assigns||[]){const t=normName(a.target);const sc=Array.isArray(a.scope)?a.scope.join('.'):(a.scope||'');const lt=(lines(repo,f)[a.line-1]||'');
   const ok=!sc||a.field||n.includes('.')||(/\.py$/.test(f)?F[repo][f].defs.some(d=>d.kind==='class'&&d.qual===sc):/^\s*(export\s+)?(const|let|var)\s/.test(lt));
   if((t===n||t===last||t.endsWith('.'+last))&&ok)asg.push({...a,file:f});}}
 const any=ds.length+asg.length>0;let truth=any,ev=ds.map(d=>d.file+':'+d.line+' '+d.qual).concat(asg.slice(0,3).map(a=>a.file+':'+a.line+' '+a.target+'=')).join(', ');
 if(k.line){truth=ds.some(d=>d.line===k.line)||asg.some(a=>a.line===k.line);}
 const all=resolveDefs(repo,k.subject,null,{prodOnly:false});const prodDefs=all.filter(d=>isProduct(d.file));
 let ck='yes';if(!files.every(isProduct))ck='no';
 const review=(!ds.length&&asg.length)||(!any)?'defined_in: assignment-only or nothing found':null;
 return R(truth,ck,ev||'no definition in '+files.join(','),review);}
function pyResolve(repo,file,mod,level){const parts=file.split('/');parts.pop();let base=parts;if(level){for(let i=1;i<level;i++)base.pop();const p=(base.join('/')+(mod?'/'+mod.replace(/\./g,'/'):'')).replace(/^\//,'');return [p+'.py',p+'/__init__.py'];}
 const p=mod.replace(/\./g,'/');return allFiles(repo).filter(f=>f.endsWith(p+'.py')||f.endsWith(p+'/__init__.py'));}
function jsResolve(file,mod){if(!mod.startsWith('.'))return [];const p=path.posix.normalize(path.posix.join(path.posix.dirname(file),mod));return [p,p+'.js',p+'.ts',p+'/index.js',p+'.mjs',p+'.cjs'];}
function labelImports(c,repo){const k=c.claim;const sf=resolveFile(repo,k.subject);if(sf.length!==1)return R(sf.length?null:false,'no','subject file '+k.subject+' resolves to '+sf.length,'imports: subject file not unique');
 const f=sf[0];const im=F[repo][f].imports||[];const obj=String(k.object).replace(/\\/g,'/');const objFiles=resolveFile(repo,obj);
 const tgt=i=>/\.py$/.test(f)?[...pyResolve(repo,f,i.module,i.level),...(i.names||[]).flatMap(n=>pyResolve(repo,f,(i.module?i.module+'.':'')+n,i.level))]:jsResolve(f,i.module);
 const hits=im.filter(i=>{const targets=tgt(i);if(/\.py$/.test(f)&&!/[\/.]/.test(obj)&&(i.names||[]).includes(obj)&&targets.some(t=>t.endsWith('/'+obj+'.py')||t.endsWith('/'+obj+'/__init__.py')))return true;
   return targets.some(t=>objFiles.includes(t))||i.module===obj||i.module===obj.replace(/\.(js|py)$/,'')||(/\.py$/.test(f)&&('.'.repeat(i.level||0)+i.module)===obj)||(/\.py$/.test(f)&&obj.includes('.')&&!obj.includes('/')&&pyResolve(repo,f,obj.replace(/^\.+/,''),(obj.match(/^\.+/)||[''])[0].length).some(t=>targets.includes(t)));});
 let truth=hits.length>0;if(truth&&k.names&&k.names.length){const got=new Set(hits.flatMap(h=>h.names));truth=k.names.every(n=>got.has(n)||got.has('*'));}
 if(k.negated)truth=!truth;const inRepo=objFiles.length===1||hits.some(i=>tgt(i).some(t=>allFiles(repo).includes(t)))||im.some(i=>/\.py$/.test(f)&&pyResolve(repo,f,i.module,i.level).some(t=>allFiles(repo).includes(t))&&(i.module===obj||('.'.repeat(i.level||0)+i.module)===obj));
 const ck=isProduct(f)&&inRepo?'yes':'no';return R(truth,ck,f+' imports: '+im.map(i=>('.'.repeat(i.level||0))+i.module+'{'+i.names.slice(0,4).join(',')+'}@'+i.line).slice(0,12).join(' '),objFiles.length>1||(!inRepo&&!/^[\w@]/.test(obj))?'imports: object resolution':null);}
const normVal=v=>String(v).replace(/\s+/g,'').replace(/"/g,"'").replace(/,([\]\)}])/g,'$1');
function evalNum(v){const s=String(v).replace(/_/g,'');if(/^[\d\s*+\-().eE]+$/.test(s)&&/\d/.test(s)){try{const n=Function('return ('+s.replace(/\*\*/g,'**')+')')();if(Number.isFinite(n))return n;}catch{}}return null;}
function labelValue(c,repo){const k=c.claim;const n=normName(k.subject);const last=n.split('.').pop().replace(/\[.*$/,'');const sites=[];
 for(const f of allFiles(repo).filter(isProduct)){const v=F[repo][f];if(!v||v.error)continue;for(const a of v.assigns){const t=normName(a.target);if(t===n||t===last||t.endsWith('.'+last)||t===`'${last}'`||t===`"${last}"`)sites.push({...a,file:f});}
  const L=lines(repo,f);L.forEach((l,i)=>{const m=new RegExp(`['"]${last}['"]\\s*:\\s*(.+?),?\\s*(#.*)?$`).exec(l);if(m)sites.push({target:last,value:m[1].replace(/\s*#.*$/,'').replace(/,\s*$/,''),line:i+1,file:f,dictkey:true,scope:''});});}
 let ss=sites;if(k.scope){const sc=String(k.scope);const scl=sc.split(/[.\/]/).filter(Boolean);const nar=ss.filter(s=>{const scope=Array.isArray(s.scope)?s.scope.join('.'):s.scope||'';return scope.includes(scl[scl.length-1])||s.file.endsWith(sc)||sc.endsWith(path.basename(s.file))||lines(repo,s.file).slice(Math.max(0,s.line-40),s.line).join('\n').includes(scl[scl.length-1]);});if(nar.length)ss=nar;}
 const cv=normVal(k.value),cn=evalNum(k.value);const eq=s=>s.value!=null&&(normVal(s.value)===cv||(cn!=null&&evalNum(s.value)===cn));
 const vals=[...new Set(ss.map(s=>normVal(s.value)))];const any=ss.some(eq);
 const words=/\b(seconds?|ms|milliseconds|MB|GB|KB|bytes|minutes?)\b|^\s*\d+(\.\d+)?\s+\w+/i.test(String(k.value))&&!/^['"]/.test(String(k.value));
 const ck=words?'no':(vals.length===1?'yes':'no');
 return R(any&&(vals.length===1||true)?any:false,ck,ss.slice(0,6).map(s=>s.file+':'+s.line+' '+s.target+'='+String(s.value).slice(0,60)).join(' | ')||'no site',vals.length!==1||!ss.length||words?'value: '+vals.length+' distinct values':null);}
function labelCount(c,repo){const k=c.claim;const rel=k.relation;let n=null,ev='',sure=true,ck='yes';
 if(rel==='definitions'){const ds=resolveDefs(repo,k.subject,k.file,{prodOnly:true});const last=lastOf(k.subject);const asg=[];for(const f of allFiles(repo).filter(isProduct)){for(const a of (F[repo][f].assigns||[]))if(normName(a.target)===last&&(Array.isArray(a.scope)?a.scope.length===0:!a.scope))asg.push(f+':'+a.line);}
   n=ds.length;ev=ds.map(d=>d.file+':'+d.line+' '+d.qual).join(', ')+(asg.length?' [module assigns: '+asg.join(',')+']':'');if(asg.length){sure=false;}}
 else if(rel==='callers'){const {cds,sites,unsure}=callersOf(repo,k.subject,k.file);n=k.unit==='call_sites'?sites.length:new Set(sites.map(s=>s.caller)).size;ev=sites.map(s=>s.caller+'@'+s.file+':'+s.line+(s.precise?'':'?')).join(', ');sure=!unsure&&cds.length===1;
   const pv=passedAsValue(repo,k.subject);if(cds.length!==1||pv.length)ck='no';if(pv.length)ev+=' [passed as value '+pv.length+']';}
 else {const ds=resolveDefs(repo,k.subject,k.file,{prodOnly:true});if(ds.length!==1){ck='no';sure=false;}const d=ds[0];if(d){const all=defsAll(repo,true);const names=new Set(all.map(x=>x.name));
   const cs=callsIn(repo,d).map(x=>calleeLast(x.callee)).filter(x=>names.has(x.last));n=new Set(cs.map(x=>x.last)).size;if(k.unit==='call_sites')n=cs.length;ev=[...new Set(cs.map(x=>x.text))].join(', ');sure=false;}}
 return R(n===k.count,ck,'computed '+n+': '+ev.slice(0,400),sure?null:'count: '+rel+' uncertain');}
const diffCache={};function hunks(repo,base,head){const key=repo+base+head;if(diffCache[key])return diffCache[key];const d=git(repo,['diff','-U0',base+'..'+(head||'HEAD')]);const out={};let file=null,old=null;
 for(const l of d.split('\n')){let m;if((m=/^--- (?:a\/(.*)|\/dev\/null)/.exec(l)))old=m[1]||null;else if((m=/^\+\+\+ (?:b\/(.*)|\/dev\/null)/.exec(l))){file=m[1]||old;out[file]=out[file]||{n:[],o:[],old};}
  else if((m=/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(l))&&file){const os=+m[1],oc=m[2]==null?1:+m[2],ns=+m[3],nc=m[4]==null?1:+m[4];out[file].o.push([os,os+Math.max(oc,1)-1,oc]);out[file].n.push([ns,ns+Math.max(nc,1)-1,nc]);}}
 return diffCache[key]=out;}
function labelChanged(c,repo){const k=c.claim;if(k.head&&!/^HEAD$/.test(k.head))return R(null,'no','head '+k.head,'changed: head not HEAD');const h=hunks(repo,k.base,k.head);
 const asFile=resolveFile(repo,k.subject);let truth,ev,ck='yes',review=null;
 if(/[\/]|\.\w+$/.test(k.subject)&&asFile.length){truth=asFile.some(f=>h[f]);ev='file diff: '+asFile.filter(f=>h[f]).join(',');}
 else{const ds=resolveDefs(repo,k.subject,k.file,{prodOnly:false});if(ds.length!==1){ck='no';}
  const touched=ds.filter(d=>h[d.file]&&h[d.file].n.some(([a,b,cnt])=>cnt>0?(a<=d.end&&b>=d.line):(a>=d.line-1&&a<=d.end)));
  // removed definitions in base
  truth=touched.length>0;ev=ds.map(d=>d.file+':'+d.line+'-'+d.end+' '+d.qual+(touched.includes(d)?' TOUCHED':'')).join(', ')||'no def at HEAD';
  if(!ds.length){review='changed: subject not defined at HEAD';}
  else if(ds.some(d=>h[d.file])&&!touched.length)review='changed: file changed, subject not touched (check decorators/deletions)';}
 if(k.negated)truth=truth==null?null:!truth;if(asFile.length&&!asFile.every(isProduct))ck='no';return R(truth,ck,ev,review);}
function labelExists(c,repo){const k=c.claim;const n=normName(k.subject);const last=n.split('.').pop();let ds=resolveDefs(repo,k.subject,null,{prodOnly:false});
 const kind=k.kind&&k.kind!=='any'?k.kind:null;if(kind&&kind!=='constant')ds=ds.filter(d=>d.kind===kind||(kind==='function'&&d.kind==='object_method')||(kind==='method'&&d.kind==='object_method'));
 const asg=[];if(!ds.length||kind==='constant')for(const f of allFiles(repo).filter(isCode)){const v=F[repo][f];if(!v||v.error)continue;for(const a of v.assigns)if(normName(a.target)===last&&(Array.isArray(a.scope)?a.scope.length===0:!a.scope))asg.push(f+':'+a.line);}
 let truth=kind==='constant'?asg.length>0:(ds.length>0||asg.length>0);const ev=ds.slice(0,4).map(d=>d.file+':'+d.line+' '+d.qual).concat(asg.slice(0,3)).join(', ')||'no definition';
 if(k.negated)truth=!truth;let ck=k.negated?'no':'yes';return R(truth,ck,ev,(!ds.length&&asg.length)?'exists: only assignments':null);}
const out=[];for(const c of ALL){let r;const repo=c.repo;try{switch(c.claim.type){case 'calls':r=labelCalls(c,repo,c.claim.subject,c.claim.object,c.claim.file,c.claim.negated);if(c.claim.negated&&r.checkable==='yes'&&passedAsValue(repo,c.claim.object).length){r.checkable='no';r.evidence+=' [callee passed as value]';}break;
 case 'called_by':r=labelCalledBy(c,repo);break;case 'defined_in':r=labelDefinedIn(c,repo);break;case 'imports':r=labelImports(c,repo);break;case 'value_of':r=labelValue(c,repo);break;case 'count':r=labelCount(c,repo);break;case 'changed':r=labelChanged(c,repo);break;case 'exists':r=labelExists(c,repo);break;}}catch(e){r=R(null,null,'ERROR '+e.message,'error');}
 // rule 3: test files named
 const named=[c.claim.file,c.claim.type==='imports'?c.claim.subject:null,c.claim.type==='defined_in'?c.claim.file:null].filter(Boolean);if(named.some(f=>!isProduct(String(f))&&/(test|spec|conftest)/i.test(String(f))))r.checkable='no';
 out.push({id:c.id,...r});}
fs.writeFileSync(S+'/labels_auto.json',JSON.stringify(out,null,1));
const st={};for(const o of out){const k=(o.review?'review':'auto')+':'+o.truth+':'+o.checkable;st[k]=(st[k]||0)+1;}console.log(st,'review',out.filter(o=>o.review).length);
