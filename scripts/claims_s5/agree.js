const fs=require('fs');const S=process.argv[2];
const P=Object.fromEntries(require(S+'/labels_primary_frozen.json').map(r=>[r.id,r]));const A=Object.fromEntries(require(S+'/claims_all.json').map(c=>[c.id,c]));
const G={};let bad=[];
for(const f of fs.readdirSync(S+'/grade').filter(f=>/^b\d+\.json$/.test(f))){const g=JSON.parse(fs.readFileSync(S+'/grade/'+f));
  for(const line of (g.text||'').split('\n')){const m=line.match(/\{.*\}/);if(!m)continue;let o;try{o=JSON.parse(m[0])}catch(e){bad.push(f+':'+line.slice(0,80));continue}
    const id=g.ids[o.n-1];if(!id){bad.push(f+' n='+o.n);continue}G[id]={truth:o.truth==='true'||o.truth===true,checkable:o.checkable,evidence:o.evidence};}}
fs.writeFileSync(S+'/labels_grader.json',JSON.stringify(G,null,1));
function kappa(pairs){const n=pairs.length;const po=pairs.filter(([a,b])=>a===b).length/n;const cats=[...new Set(pairs.flat())];let pe=0;for(const c of cats){pe+=(pairs.filter(p=>p[0]===c).length/n)*(pairs.filter(p=>p[1]===c).length/n);}return {n,raw:+po.toFixed(3),kappa:+((po-pe)/(1-pe)).toFixed(3)};}
const ids=Object.keys(P).filter(id=>G[id]);console.log('graded',ids.length,'bad',bad.length,bad.slice(0,5));
const row=(sel)=>({truth:kappa(sel.map(id=>[P[id].truth,G[id].truth])),checkable:kappa(sel.map(id=>[P[id].checkable,G[id].checkable]))});
console.log('overall',JSON.stringify(row(ids)));
for(const t of [...new Set(ids.map(id=>A[id].claim.type))])console.log(t,JSON.stringify(row(ids.filter(id=>A[id].claim.type===t))));
const dis=ids.filter(id=>P[id].truth!==G[id].truth||P[id].checkable!==G[id].checkable);
console.log('disagreements',dis.length,'truth',dis.filter(id=>P[id].truth!==G[id].truth).length,'checkable',dis.filter(id=>P[id].checkable!==G[id].checkable).length);
fs.writeFileSync(S+'/disagreements.json',JSON.stringify(dis,null,1));
