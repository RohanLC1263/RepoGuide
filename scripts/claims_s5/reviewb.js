const fs=require('fs');const S=process.argv[2];const C=JSON.parse(fs.readFileSync(S+'/claims_raw.json'));
const words={zero:0,one:1,two:2,three:3,four:4,five:5,six:6,seven:7,eight:8,nine:9,ten:10,eleven:11,twelve:12,once:1,twice:2,single:1,only:1};
const has=(st,name)=>{if(!name)return true;const parts=String(name).split(/[.\/]/).filter(Boolean);const last=(parts[parts.length-1]||String(name)).replace(/\(\)$/,'').replace(/\.(py|js|ts)$/,'');return st.includes(last)||st.includes(String(name));};
const flags=[];C.forEach((c,i)=>{const k=c.claim,st=c.source_text;const why=[];
 for(const f of ['subject','object']) if(k[f]&&!has(st,k[f])) why.push(f);
 if(k.file&&!has(st,k.file)) why.push('file');
 if(k.type==='value_of'&&!st.replace(/\s/g,'').includes(String(k.value).replace(/\s/g,''))) why.push('value');
 if(k.type==='count'){const n=k.count;const re=new RegExp('\\b'+n+'\\b');if(!re.test(st)&&!Object.entries(words).some(([w,v])=>v===n&&new RegExp('\\b'+w+'\\b','i').test(st))) why.push('count');}
 if(k.type==='defined_in'&&k.line&&!st.includes(String(k.line))) why.push('line');
 if(why.length) flags.push({i,why,claim:k,st,key:c.source_key});});
console.log('flagged',flags.length);for(const f of flags) console.log(f.i,f.key,f.why.join(','),JSON.stringify(f.claim),'\n   <<',f.st.replace(/\s+/g,' ').slice(0,260));
