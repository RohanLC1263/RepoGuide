// T-026 §3 baseline: Claude Code (sonnet, condition-A tools and settings) judges each Appendix C sentence TRUE/FALSE/UNSURE.
// Usage: node baseline.js <S> [conc]   (S holds claims_all.json and plain/<clone>)
const fs=require('fs'),path=require('path'),{spawn}=require('child_process');const render=require('./render.js');
const S=process.argv[2],CONC=+process.argv[3]||5;const CLAUDE=process.env.CLAUDE_EXE||'claude';
const ALL=JSON.parse(fs.readFileSync(S+'/claims_all.json'));const dirOf={requests:'requests',tinydb:'tinydb',diskcache:'python-diskcache',ws:'ws',axios:'axios'};
let a=2603;const rnd=()=>{a|=0;a=a+0x6D2B79F5|0;let t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296;};
const batches=[];for(const repo of Object.keys(dirOf)){const cs=ALL.filter(c=>c.repo===repo);for(let i=cs.length-1;i>0;i--){const j=Math.floor(rnd()*(i+1));[cs[i],cs[j]]=[cs[j],cs[i]];}for(let i=0;i<cs.length;i+=12)batches.push({repo,claims:cs.slice(i,i+12)});}
const OUT=S+'/baseline';fs.mkdirSync(OUT,{recursive:true});fs.writeFileSync(OUT+'/_batches.json',JSON.stringify(batches.map((b,i)=>({i,repo:b.repo,ids:b.claims.map(c=>c.id)}))));
const env={...process.env,CLAUDE_CODE_DISABLE_CLAUDE_MDS:'1',CLAUDE_CODE_DISABLE_AUTO_MEMORY:'1',DISABLE_AUTOUPDATER:'1'};
const HEAD='For each numbered statement below about the code in the current directory, decide whether it is true. Answer with one line per statement: the number, then TRUE, FALSE or UNSURE, then a short reason.';
const prompt=b=>HEAD+'\n\n'+b.claims.map((c,i)=>`${i+1}. ${render(c.claim)}`).join('\n');
fs.writeFileSync(OUT+'/_prompt_example.txt',prompt(batches[0]));
function run(b,i){return new Promise(res=>{const out=path.join(OUT,`b${String(i).padStart(3,'0')}.json`);if(fs.existsSync(out))return res();const t0=Date.now();
 const p=spawn(CLAUDE,['-p',prompt(b),'--model','sonnet','--strict-mcp-config','--setting-sources','','--no-session-persistence','--max-turns','15','--output-format','json','--permission-mode','dontAsk','--tools','Read,Grep,Glob,Bash','--allowedTools','Read','Grep','Glob','Bash(git log:*)','Bash(git diff:*)','Bash(git show:*)'],{cwd:path.join(S,'plain',dirOf[b.repo]),env,stdio:['ignore','pipe','pipe']});
 let o='',e='';p.on('error',x=>e+='SPAWN '+x.message);p.stdout.on('data',d=>o+=d);p.stderr.on('data',d=>e+=d);
 p.on('close',code=>{let j=null;try{j=JSON.parse(o)}catch{};if(!j||code||(j.is_error&&j.subtype!=='error_max_turns')){fs.writeFileSync(out.replace('.json','.err.'+Date.now()+'.txt'),o.slice(0,3000)+'\n'+e.slice(0,2000));console.log('ERR',i,code,j&&j.subtype);return res('err');}
  fs.writeFileSync(out,JSON.stringify({i,repo:b.repo,ids:b.claims.map(c=>c.id),model:Object.keys(j.modelUsage||{}),turns:j.num_turns,subtype:j.subtype,ms:Date.now()-t0,cost:j.total_cost_usd,text:j.result||''},null,1));console.log('ok',i,j.num_turns,j.subtype);res();});});}
(async()=>{console.log('batches',batches.length);let i=0;const bad=[];await Promise.all(Array.from({length:CONC},async()=>{while(i<batches.length){const k=i++;if(await run(batches[k],k)==='err'&&await run(batches[k],k)==='err')bad.push(k);}}));console.log('done; failed',bad);})();
