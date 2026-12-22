// T-026 S5 extraction (prereg §1.2 / Appendix A). Usage: node extract.js <S> <inputsJson> <outDir> [conc]
// inputsJson: [{key, question, answer}]
const fs=require('fs'),path=require('path'),{spawn}=require('child_process');
const [S,inp,outDir]=process.argv.slice(2); const CONC=+process.argv[5]||5;
const CLAUDE=process.env.CLAUDE_EXE||'claude';
const md=fs.readFileSync('C:/Projects/RepoGuide/eval_data/benchmark_fr/claims_S5_prereg.md','utf8');
const appA=md.split('## Appendix A')[1].split('## Appendix B')[0].split('\n').filter(l=>l.startsWith('>')).map(l=>l.replace(/^> ?/,'')).join('\n');
if(!appA.includes('{question}')||!appA.includes('{answer}')) throw new Error('template');
const env={...process.env,CLAUDE_CODE_DISABLE_CLAUDE_MDS:'1',CLAUDE_CODE_DISABLE_AUTO_MEMORY:'1',DISABLE_AUTOUPDATER:'1'};
const items=JSON.parse(fs.readFileSync(inp,'utf8')); fs.mkdirSync(outDir,{recursive:true});
fs.writeFileSync(path.join(outDir,'_template.txt'),appA);
function run(it){return new Promise(res=>{const out=path.join(outDir,it.key+'.json'); if(fs.existsSync(out)) return res();
 const prompt=appA.replace('{question}',()=>it.question).replace('{answer}',()=>it.answer);
 const p=spawn(CLAUDE,['-p',prompt,'--model','opus','--tools','','--strict-mcp-config','--setting-sources','','--no-session-persistence','--output-format','json'],{cwd:path.join(S,'empty'),env,stdio:['ignore','pipe','pipe']});
 let o='',e=''; p.on('error',x=>e+='SPAWN '+x.message); p.stdout.on('data',d=>o+=d); p.stderr.on('data',d=>e+=d);
 p.on('close',code=>{let j=null;try{j=JSON.parse(o)}catch{}; if(!j||j.is_error||code){console.log('ERR',it.key,code,e.slice(0,300));return res('err');}
  fs.writeFileSync(out,JSON.stringify({key:it.key,model:Object.keys(j.modelUsage||{}),text:j.result},null,1)); console.log('ok',it.key); res();});});}
(async()=>{let i=0;const bad=[];await Promise.all(Array.from({length:CONC},async()=>{while(i<items.length){const it=items[i++];if(await run(it)==='err'&&await run(it)==='err')bad.push(it.key);}}));console.log('done; failed:',bad);})();
