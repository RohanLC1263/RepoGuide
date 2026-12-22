// T-026 S5 collection: condition A and B answers (prereg §1.1). Usage: node collect.js <S> [concurrency]
const fs=require('fs'),path=require('path'),{spawn}=require('child_process');
const S=process.argv[2], CONC=+process.argv[3]||5;
const CLAUDE=path.join(require('child_process').execSync('npm root -g').toString().trim(),'@anthropic-ai/claude-code/bin/claude.exe');
const md=fs.readFileSync('C:/Projects/RepoGuide/eval_data/benchmark_fr/claims_S5_prereg.md','utf8');
const qs=[...md.matchAll(/^\| (\w\w\d) \| ([\w-]+) \| (.+) \|$/gm)].map(m=>({id:m[1],repo:m[2],question:m[3]}));
if(qs.length!==40) throw new Error('expected 40 questions, got '+qs.length);
const dir={requests:'requests',tinydb:'tinydb',diskcache:'python-diskcache',ws:'ws',axios:'axios'};
const pin={requests:'69f84847',tinydb:'edff96ae',diskcache:'ebfa37cd',ws:'b54ca101',axios:'cb4fd743'};
const proj={requests:'requests (Python HTTP library, psf/requests)',tinydb:'TinyDB (Python document database, msiemens/tinydb)',diskcache:'python-diskcache (grantjenks/python-diskcache)',ws:'ws (Node.js WebSocket library, websockets/ws)',axios:'axios (JavaScript HTTP client, axios/axios)'};
const A=q=>`You are helping a developer understand the code in the current directory. Answer the question below. Be specific: name the functions, methods, classes and files involved, with line numbers, values and callers where they matter. Keep the answer under 250 words.\n\nQuestion: ${q.question}`;
const B=q=>`You are helping a developer understand the ${proj[q.repo]} project (the source repository at commit ${pin[q.repo]}). You cannot open the files; answer from what you know. Be specific: name the functions, methods, classes and files involved, with line numbers, values and callers where they matter. Keep the answer under 250 words.\n\nQuestion: ${q.question}`;
const isChange=q=>/changed in the last/.test(q.question);
const env={...process.env,CLAUDE_CODE_DISABLE_CLAUDE_MDS:'1',CLAUDE_CODE_DISABLE_AUTO_MEMORY:'1',DISABLE_AUTOUPDATER:'1'};
const common=['--model','sonnet','--strict-mcp-config','--setting-sources','','--no-session-persistence','--max-turns','15','--output-format','json'];
const jobs=[];
for(const q of qs){ jobs.push({key:`A_${q.id}`,q,cond:'A',cwd:path.join(S,'plain',dir[q.repo]),prompt:A(q),args:[...common,'--permission-mode','dontAsk','--tools','Read,Grep,Glob,Bash','--allowedTools','Read','Grep','Glob','Bash(git log:*)','Bash(git diff:*)','Bash(git show:*)']});
  if(!isChange(q)) jobs.push({key:`B_${q.id}`,q,cond:'B',cwd:path.join(S,'empty'),prompt:B(q),args:[...common,'--tools','']}); }
console.log('jobs',jobs.length);
function run(j){return new Promise(res=>{const out=path.join(S,'runs',j.key+'.json'); if(fs.existsSync(out)){return res();}
  const t0=Date.now(); const p=spawn(CLAUDE,['-p',j.prompt,...j.args],{cwd:j.cwd,env,stdio:['ignore','pipe','pipe']}); let o='',e='';
  p.on('error',err=>{e+='SPAWN '+err.message;}); p.stdout.on('data',d=>o+=d); p.stderr.on('data',d=>e+=d);
  p.on('close',code=>{let parsed=null; try{parsed=JSON.parse(o)}catch{}
    const rec={key:j.key,id:j.q.id,repo:j.q.repo,condition:j.cond,question:j.q.question,prompt:j.prompt,exit:code,ms:Date.now()-t0,
      model:parsed?Object.keys(parsed.modelUsage||{}):null,result:parsed?parsed.result:null,is_error:parsed?parsed.is_error:true,num_turns:parsed?parsed.num_turns:null,
      permission_denials:parsed?parsed.permission_denials:null,stderr:e.slice(0,2000),raw:parsed?null:o.slice(0,4000)};
    if(code!==0||!parsed||parsed.is_error){ fs.writeFileSync(path.join(S,'runs',j.key+'.error.'+Date.now()+'.json'),JSON.stringify(rec,null,1)); console.log('ERR',j.key,code); res('err'); }
    else { fs.writeFileSync(out,JSON.stringify(rec,null,1)); console.log('ok',j.key,rec.ms,rec.num_turns); res(); } }); });}
(async()=>{let i=0; const errs=[]; await Promise.all(Array.from({length:CONC},async()=>{while(i<jobs.length){const j=jobs[i++]; let r=await run(j); if(r==='err'){r=await run(j); if(r==='err') errs.push(j.key);} }})); console.log('done; failed twice:',errs);})();
