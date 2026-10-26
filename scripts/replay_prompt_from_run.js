// Replays the production evidence-prompt packer over the packets stored in an eval run JSON
// (no model, no repo edits) and records, per question, the rebuilt prompt, packed units, gate
// outcome and whether given source lines reached the prompt. Built for ledger #77 (urllib3).
// Usage: node scripts/replay_prompt_from_run.js <dir containing out/> <run.json> <outDir>
// Needle labels below are specific to the urllib3 @ d07367de question set in questions.json.
const fs=require('fs'),path=require('path');
const ep=require(process.argv[2]+'/out/prompts/evidencePrompt.js');
const run=JSON.parse(fs.readFileSync(process.argv[3]));
const outDir=process.argv[4]; fs.mkdirSync(outDir,{recursive:true});
const N={ // needed lines: [label, needle]
u3_n1:[['retry.py:216 DEFAULT_BACKOFF_MAX = 120','DEFAULT_BACKOFF_MAX = 120'],['retry.py:339 ldexp','math.ldexp(self.backoff_factor, consecutive_errors_len - 1)'],['retry.py:344 min/max','max(0, min(self.backoff_max, backoff_value))']],
u3_n2:[['retry.py:220 DEFAULT_RETRY_AFTER_MAX = 21600','DEFAULT_RETRY_AFTER_MAX: typing.Final[int] = 21600'],['retry.py:346 parse_retry_after','def parse_retry_after'],['retry.py:365-366 clamp','retry_after_max']],
u3_n4:[['retry.py:339 ldexp','math.ldexp(self.backoff_factor, consecutive_errors_len - 1)'],['retry.py:344 min/max','max(0, min(self.backoff_max, backoff_value))']],
u3_b1:[['retry.py:202-204 DEFAULT_ALLOWED_METHODS','DEFAULT_ALLOWED_METHODS = frozenset('],['retry.py:424-430 _is_method_retryable','def _is_method_retryable'],['retry.py:441-445 is_retry','def is_retry']],
u3_b4:[['retry.py:516-519 read reraise','read is False or method is None or not self._is_method_retryable(method)'],['retry.py:424-430 _is_method_retryable','def _is_method_retryable'],['retry.py:202-204 DEFAULT_ALLOWED_METHODS','DEFAULT_ALLOWED_METHODS = frozenset(']],
u3_f3:[['retry.py:202-204 DEFAULT_ALLOWED_METHODS','DEFAULT_ALLOWED_METHODS = frozenset('],['retry.py:227 total=10','total: bool | int | None = 10'],['retry.py:235 backoff_factor=0','backoff_factor: float = 0'],['retry.py:578 Retry.DEFAULT','Retry.DEFAULT = Retry(3)']]};
// value-equal alternates (any packed unit/fact carrying the same value)
const ALT={'DEFAULT_BACKOFF_MAX = 120':['DEFAULT_BACKOFF_MAX','=120','= 120'],'DEFAULT_RETRY_AFTER_MAX: typing.Final[int] = 21600':['21600'],'DEFAULT_ALLOWED_METHODS = frozenset(':['"HEAD", "GET", "PUT", "DELETE", "OPTIONS", "TRACE"']};
const rows=[]; const e=console.error;
for(const r of run.results){ const p=r.telemetry.packet; console.error=()=>{}; const {messages,telemetry:t}=ep.buildEvidenceMessagesWithTelemetry(p); console.error=e;
 const sys=messages[0].content; const packed=new Set(t.packedItemIds); const packedFacts=new Set(t.packedFactIds||[]);
 const items=p.items.filter(i=>packed.has(i.id)).map(i=>({file:i.file.replace(/^.*u3[\/]/,''),lines:i.startLine+'-'+i.endLine,symbol:i.symbol,type:i.type,chars:i.content.length}));
 const retryCls=p.items.find(i=>i.symbol==='Retry'&&i.type==='class'&&/util[\/]retry\.py$/.test(i.file));
 const clsPacked=retryCls&&packed.has(retryCls.id);
 let clsKept=null; if(clsPacked){const m=sys.indexOf('class Retry'); clsKept=m;}
 const dir=path.join(outDir,r.id); fs.mkdirSync(dir,{recursive:true});
 fs.writeFileSync(path.join(dir,'prompt_system.txt'),sys); fs.writeFileSync(path.join(dir,'prompt_user.txt'),messages[messages.length-1].content);
 fs.writeFileSync(path.join(dir,'draft.txt'),r.telemetry.synthesizedAnswer||''); 
 const g=r.telemetry.answerGate; fs.writeFileSync(path.join(dir,'gate.json'),JSON.stringify({outcome:g.outcome,checks:g.checks,unsupported_claims:g.unsupported_claims,diagnostics:g.diagnostics,confidence:r.confidence,finalAnswer:g.finalAnswer},null,2));
 fs.writeFileSync(path.join(dir,'packed_units.json'),JSON.stringify({telemetry:{estPromptTokens:t.estPromptTokens,promptChars:t.promptChars,itemsPacked:t.itemsPacked,itemsDropped:t.itemsDropped,itemsTruncated:t.itemsTruncated,factsPacked:t.factsPacked,factsDropped:t.factsDropped},retryClassUnit:retryCls?{chars:retryCls.content.length,packed:!!clsPacked}:null,packedItems:items},null,2));
 const need=N[r.id].map(([label,nd])=>{const alt=(ALT[nd]||[]).filter(a=>sys.includes(a)); return {label,inPrompt:sys.includes(nd),valueEqualAlternatesInPrompt:alt}});
 rows.push({id:r.id,gate:g.outcome,conf:r.confidence&&r.confidence.level,promptTokens:t.estPromptTokens,itemsPacked:t.itemsPacked,factsPacked:t.factsPacked,clsUnitChars:retryCls&&retryCls.content.length,clsPacked,need});
 fs.writeFileSync(path.join(dir,'needed_lines.json'),JSON.stringify(need,null,2));
}
fs.writeFileSync(path.join(outDir,'summary.json'),JSON.stringify(rows,null,2));
for(const x of rows){console.log(x.id,'gate',x.gate,x.conf,'tok',x.promptTokens,'items',x.itemsPacked,'facts',x.factsPacked,'RetryClassUnit',x.clsUnitChars,'packed',x.clsPacked);for(const n of x.need)console.log('   ',n.inPrompt?'YES':'no ',n.label,n.valueEqualAlternatesInPrompt.length?('| alt in prompt: '+JSON.stringify(n.valueEqualAlternatesInPrompt)):'');}
