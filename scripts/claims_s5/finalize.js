// Merge auto labels with hand overrides into primary labels (before reading grader output).
const fs=require('fs');const S=process.argv[2];
const L=require(S+'/labels_auto.json'),O=require(S+'/overrides.json'),A=require(S+'/claims_all.json');
const byId=Object.fromEntries(A.map(c=>[c.id,c]));
const out=L.map(l=>{const o=O[l.id];
  if(o) return {id:l.id,truth:o.truth,checkable:o.checkable,evidence:o.note,method:'hand'};
  if(l.truth===null) throw new Error('unresolved '+l.id);
  return {id:l.id,truth:l.truth,checkable:l.checkable,evidence:l.evidence.slice(0,300),method:l.review?'aid+hand-accepted':'aid'};});
// rule 4: negated exists are never checkable
for(const r of out){const c=byId[r.id].claim;if(c.type==='exists'&&c.negated&&r.checkable!=='no'){r.checkable='no';}}
fs.writeFileSync(S+'/labels_primary.json',JSON.stringify(out,null,1));
const t={};for(const r of out){const k=byId[r.id].claim.type;t[k]=t[k]||{T:0,F:0,TC:0,FC:0};r.truth?t[k].T++:t[k].F++;if(r.checkable==='yes')r.truth?t[k].TC++:t[k].FC++;}
console.log(t);console.log('true',out.filter(r=>r.truth).length,'false',out.filter(r=>!r.truth).length,'checkable',out.filter(r=>r.checkable==='yes').length,'hand',out.filter(r=>r.method==='hand').length);
