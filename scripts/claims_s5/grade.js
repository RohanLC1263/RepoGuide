// T-026 §2.2 blind second grader (Appendix B). Usage: node grade.js <S> [conc]
const fs=require('fs'),path=require('path'),{spawn}=require('child_process');const render=require('./render.js');
const S=process.argv[2],CONC=+process.argv[3]||5;const CLAUDE=process.env.CLAUDE_EXE||'claude';
const md=fs.readFileSync('C:/Projects/RepoGuide/eval_data/benchmark_fr/claims_S5_prereg.md','utf8');
const rules=md.split('**Truth rules:**')[1].split('### 2.2')[0].trim();const truthRules='Truth rules:\n'+rules.split('**Checkable rules**')[0].trim()+'\n\nCheckable rules'+rules.split('**Checkable rules**')[1];
const app=md.split('## Appendix B')[1].split('## Appendix C')[0].split('\n').filter(l=>l.startsWith('>')).map(l=>l.replace(/^> ?/,'')).join('\n');
const ALL=JSON.parse(fs.readFileSync(S+'/claims_all.json'));const dirOf={requests:'requests',tinydb:'tinydb',diskcache:'python-diskcache',ws:'ws',axios:'axios'};
let a=2602;const rnd=()=>{a|=0;a=a+0x6D2B79F5|0;let t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296;};
const batches=[];for(const repo of Object.keys(dirOf)){const cs=ALL.filter(c=>c.repo===repo);for(let i=cs.length-1;i>0;i--){const j=Math.floor(rnd()*(i+1));[cs[i],cs[j]]=[cs[j],cs[i]];}for(let i=0;i<cs.length;i+=12)batches.push({repo,claims:cs.slice(i,i+12)});}
fs.mkdirSync(S+'/grade',{recursive:true});fs.writeFileSync(S+'/grade/_batches.json',JSON.stringify(batches.map((b,i)=>({i,repo:b.repo,ids:b.claims.map(c=>c.id)}))));
const env={...process.env,CLAUDE_CODE_DISABLE_CLAUDE_MDS:'1',CLAUDE_CODE_DISABLE_AUTO_MEMORY:'1',DISABLE_AUTOUPDATER:'1'};
function prompt(b){const list=b.claims.map((c,i)=>{const k={...c.claim};delete k.id;return `${i+1}. ${JSON.stringify(k)}\n   ${render(k)}`;}).join('\n');
 return app.replace('{the truth rules and checkable rules of section 2.1, verbatim}',()=>truthRules).replace('{numbered claims}',()=>list);}
fs.writeFileSync(S+'/grade/_prompt_example.txt',prompt(batches[0]));
function run(b,i){return new Promise(res=>{const out=path.join(S,'grade',`b${String(i).padStart(3,'0')}.json`);if(fs.existsSync(out))return res();
 const p=spawn(CLAUDE,['-p',prompt(b),'--model','opus','--strict-mcp-config','--setting-sources','','--no-session-persistence','--max-turns','40','--output-format','json','--permission-mode','dontAsk','--tools','Read,Grep,Glob,Bash','--allowedTools','Read','Grep','Glob','Bash(git grep:*)','Bash(git log:*)','Bash(git diff:*)','Bash(git show:*)'],{cwd:path.join(S,'plain',dirOf[b.repo]),env,stdio:['ignore','pipe','pipe']});
 let o='',e='';p.on('error',x=>e+='SPAWN '+x.message);p.stdout.on('data',d=>o+=d);p.stderr.on('data',d=>e+=d);
 p.on('close',code=>{let j=null;try{j=JSON.parse(o)}catch{};if(!j||j.is_error||code){fs.writeFileSync(out.replace('.json','.err.'+Date.now()+'.txt'),o.slice(0,3000)+'\n'+e.slice(0,2000));console.log('ERR',i,code,j&&j.subtype);return res('err');}
  fs.writeFileSync(out,JSON.stringify({i,repo:b.repo,ids:b.claims.map(c=>c.id),model:Object.keys(j.modelUsage||{}),turns:j.num_turns,cost:j.total_cost_usd,text:j.result},null,1));console.log('ok',i,j.num_turns,j.total_cost_usd);res();});});}
(async()=>{console.log('batches',batches.length);let i=0;const bad=[];await Promise.all(Array.from({length:CONC},async()=>{while(i<batches.length){const k=i++;if(await run(batches[k],k)==='err'&&await run(batches[k],k)==='err')bad.push(k);}}));console.log('done; failed',bad);})();
