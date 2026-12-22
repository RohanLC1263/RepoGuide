// T-026 §1.4 synthetic perturbations, seed 26. Usage: node perturb.js <S>
const fs=require('fs'),path=require('path'),{execFileSync}=require('child_process');
const S=process.argv[2];const C=JSON.parse(fs.readFileSync(S+'/claims_raw.json'));
let a=26;const rnd=()=>{a|=0;a=a+0x6D2B79F5|0;let t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296;};
const pick=arr=>arr[Math.floor(rnd()*arr.length)];
const dirOf={requests:'requests',tinydb:'tinydb',diskcache:'python-diskcache',ws:'ws',axios:'axios'};
const EXCL_DIR=/(^|\/)(test|tests|__tests__|spec|specs|doc|docs|example|examples|bench|benchmark|benchmarks|node_modules|vendor|dist|build)\//;
const EXCL_FILE=/(^|\/)(test_[^\/]*\.py|[^\/]*_test\.[^\/]+|[^\/]*\.test\.[^\/]+|[^\/]*\.spec\.[^\/]+|conftest\.py|[^\/]*\.min\.js)$/;
const isProduct=f=>/\.(py|js|jsx|mjs|cjs|ts|tsx|mts|cts)$/.test(f)&&!EXCL_DIR.test(f)&&!EXCL_FILE.test(f);
const lang=f=>/\.py$/.test(f)?'py':'js';
const cache={};const git=(repo,args)=>execFileSync('git',args,{cwd:path.join(S,'plain',dirOf[repo]),maxBuffer:64<<20}).toString();
const files=repo=>cache['f'+repo]||(cache['f'+repo]=git(repo,['ls-files']).split('\n').filter(isProduct).sort());
const DEF_PY=/^\s*(?:async\s+)?def\s+([A-Za-z_]\w*)|^\s*class\s+([A-Za-z_]\w*)/;
const DEF_JS=/^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)|^\s*(?:export\s+)?class\s+([A-Za-z_$][\w$]*)|^\s{2,}(?:static\s+)?(?:async\s+)?(?:get\s+|set\s+)?\*?([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*\{|^\s*(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s+)?(?:function|\([^)]*\)\s*=>|[A-Za-z_$][\w$]*\s*=>)/;
const KW=new Set(['if','for','while','switch','catch','function','return','constructor']);
function defs(repo){if(cache['d'+repo])return cache['d'+repo];const out=[];
 for(const f of files(repo)){const txt=fs.readFileSync(path.join(S,'plain',dirOf[repo],f),'utf8').split('\n');const re=lang(f)==='py'?DEF_PY:DEF_JS;
  txt.forEach((l,i)=>{const m=re.exec(l);if(m){const n=m.slice(1).find(Boolean);if(n&&!KW.has(n))out.push({name:n,file:f,line:i+1});}});}
 return cache['d'+repo]=out;}
const last=n=>String(n).replace(/\(\)$/,'').split(/[.#]/).pop();
const defFile=(repo,name)=>{const ds=defs(repo).filter(d=>d.name===last(name));return ds.length?ds[0].file:null;};
const SWAPS=[['get','fetch'],['is','has'],['set','update'],['add','append'],['remove','delete']];
function renameExists(s){for(const [x,y] of SWAPS){for(const [p,q] of [[x,y],[y,x]]){const re=new RegExp('^'+p+'(?=[A-Z_])');if(re.test(s))return s.replace(re,q);}}
 return /_/.test(s)||/^[a-z0-9]+$/.test(s)?s+'_v2':s+'V2';}
function value(v){const s=String(v).trim();if(/^[\d\s*+\-()]+$/.test(s)&&/\d/.test(s)&&/[*+\-]/.test(s.replace(/^-/,''))){const n=Function('return ('+s+')')();if(Number.isFinite(n))return String(n===0?1:n*2);}const br=/^\[.*\]$|^\{.*\}$|^\(.*\)$/s.test(s)?[s[0],s[s.length-1]]:null;if(br){const inner=value(s.slice(1,-1));return br[0]+inner+br[1];}if(/^-?\d+(\.\d+)?$/.test(s)){const n=Number(s);return n===0?'1':String(n*2).replace(/^(\d+)$/,'$1')+(s.includes('.')&&Number.isInteger(n*2)?'.0':'');}
 const flip={True:'False',False:'True',true:'false',false:'true'};if(flip[s])return flip[s];if(['None','null','undefined'].includes(s))return '0';
 const q=/^(['"`]).*\1$/s.test(s)&&s.length>2?s[0]:'';const body=q?s.slice(1,-1):s;const nb=body.slice(0,-1)+(body.slice(-1)==='x'?'y':'x');return q+nb+q;}
const untouched={};function untouchedFn(repo,base){const k=repo+base;if(!untouched[k]){const changed=new Set(git(repo,['diff','--name-only',base+'..HEAD']).split('\n'));untouched[k]=defs(repo).filter(d=>!changed.has(d.file)&&lang(d.file)==='py'||!changed.has(d.file));}return untouched[k];}
const per={},out=[];
for(const [idx,c] of C.entries()){if(!['A','B'].includes(c.condition))continue;const k=c.claim,t=k.type;per[t]=per[t]||0;if(per[t]>=25)continue;
 let n=null,rule='';const repo=c.repo;
 try{switch(t){
 case 'exists': n={...k,subject:renameExists(last(k.subject))};rule='rename subject';break;
 case 'defined_in': if(k.line){n={...k,line:k.line+7};rule='line+7';}else{const fs2=files(repo).filter(f=>lang(f)===lang(k.file)&&f!==k.file&&!f.endsWith(k.file));if(fs2.length){n={...k,file:pick(fs2)};rule='swap file';}}break;
 case 'calls':{const f=defFile(repo,k.object);if(f){const cands=[...new Set(defs(repo).filter(d=>d.file===f&&d.name!==last(k.object)&&d.name!==last(k.subject)).map(d=>d.name))];if(cands.length){n={...k,object:pick(cands)};rule='swap callee (same file as original callee '+f+')';}}break;}
 case 'called_by':{const f=defFile(repo,k.object);if(f){const cands=[...new Set(defs(repo).filter(d=>d.file===f&&d.name!==last(k.object)&&d.name!==last(k.subject)).map(d=>d.name))];if(cands.length){n={...k,object:pick(cands)};rule='swap caller (same file as original caller '+f+')';}}break;}
 case 'imports':{const fs2=files(repo).filter(f=>!String(k.object).includes(f.replace(/\.(py|js)$/,''))&&f!==k.subject);if(fs2.length){n={...k,object:pick(fs2)};delete n.names;rule='swap import target';}break;}
 case 'value_of': n={...k,value:value(k.value)};rule='perturb value';break;
 case 'count':{const opts=[1,2];if(k.count>0)opts.push(-1);const d=pick(opts);n={...k,count:k.count+d};rule='count '+(d>0?'+':'')+d;break;}
 case 'changed':{if(rnd()<0.5){n={...k,negated:!k.negated};if(!n.negated)delete n.negated;rule='flip negated';}else{const u=untouchedFn(repo,k.base);if(u.length){const d=pick(u);n={...k,subject:d.name,file:d.file};rule='untouched function';}}break;}
 }}catch(e){rule='error '+e.message;}
 if(n){per[t]++;out.push({source_key:'synthetic',condition:'synthetic',qid:c.qid,repo,claim:n,perturbed_from:idx,perturbation:rule,source_text:null});}}
fs.writeFileSync(S+'/claims_synth.json',JSON.stringify(out,null,1));console.log(per,out.length);
