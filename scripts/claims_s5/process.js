// T-026 §1.2 steps 2-4: parse extractor output, validate, mechanical checks (a) verbatim, (c) exact duplicate.
// Usage: node process.js <S>  -> $S/claims_raw.json (all), $S/dropped.json
const fs=require('fs'),path=require('path');
const S=process.argv[2];
const Ajv=require('C:/Projects/RepoGuide/node_modules/ajv');
const schema=JSON.parse(fs.readFileSync('C:/Projects/RepoGuide/docs/mcp/claims.schema.json','utf8'));
const ajv=new Ajv({allErrors:true}); const validate=ajv.compile(schema);
const reports=JSON.parse(fs.readFileSync(path.join(S,'report_passages.json'),'utf8'));
const sources={};
for(const f of fs.readdirSync(path.join(S,'runs')).filter(f=>/^[AB]_\w+\.json$/.test(f))){const r=JSON.parse(fs.readFileSync(path.join(S,'runs',f)));sources[r.key]={key:r.key,condition:r.condition,qid:r.id,repo:r.repo,question:r.question,answer:r.result};}
for(const p of reports) sources[p.key]={key:p.key,condition:'report',qid:p.key,repo:p.repo,question:p.question,answer:p.answer,src:p.src};
const out=[],dropped=[];const norm=s=>s.replace(/\s+/g,' ').trim();
for(const k of Object.keys(sources).sort()){const src=sources[k];const ef=path.join(S,'extract',k+'.json'); if(!fs.existsSync(ef)){dropped.push({key:k,why:'no extraction'});continue;}
  const text=JSON.parse(fs.readFileSync(ef)).text; let arr;
  try{const m=text.match(/\[[\s\S]*\]/); arr=JSON.parse(m?m[0]:text);}catch(e){dropped.push({key:k,why:'unparseable extractor output',text});continue;}
  const seen=new Set();
  arr.forEach((c,i)=>{const st=c.source_text; const claim={...c}; delete claim.source_text;
    if(!validate(claim)){dropped.push({key:k,i,why:'schema',errors:ajv.errorsText(validate.errors),claim:c});return;}
    if(typeof st!=='string'||!norm(src.answer).includes(norm(st))){dropped.push({key:k,i,why:'(a) source_text not verbatim',claim:c});return;}
    const sig=JSON.stringify(claim); if(seen.has(sig)){dropped.push({key:k,i,why:'(c) duplicate',claim:c});return;} seen.add(sig);
    out.push({source_key:k,condition:src.condition,qid:src.qid,repo:src.repo,claim,source_text:st});});
}
fs.writeFileSync(path.join(S,'claims_raw.json'),JSON.stringify(out,null,1));fs.writeFileSync(path.join(S,'dropped.json'),JSON.stringify(dropped,null,1));
const by={};for(const c of out){const k=c.condition+':'+c.claim.type;by[k]=(by[k]||0)+1;}
console.log('kept',out.length,'dropped',dropped.length,JSON.stringify(dropped.reduce((m,d)=>(m[d.why]=(m[d.why]||0)+1,m),{})));console.log(by);
fs.writeFileSync(path.join(S,'sources.json'),JSON.stringify(sources,null,1));
