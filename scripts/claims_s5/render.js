// Appendix C sentence templates
module.exports=function render(k){const F=k.file?` (in \`${k.file}\`)`:'';switch(k.type){
case 'exists':return k.negated?`There is no \`${k.subject}\` defined in this repository.`:`\`${k.subject}\` is defined in this repository${k.kind&&k.kind!=='any'?` as a ${k.kind}`:''}.`;
case 'defined_in':return `\`${k.subject}\` is defined in \`${k.file}\`${k.line?` at line ${k.line}`:''}.`;
case 'calls':return k.negated?`\`${k.subject}\`${F} does not call \`${k.object}\` directly.`:`\`${k.subject}\`${F} calls \`${k.object}\` directly.`;
case 'called_by':return k.negated?`\`${k.subject}\`${F} is not called by \`${k.object}\`.`:k.only?`\`${k.subject}\`${F} is only called (directly, in non-test code) from \`${k.object}\`.`:`\`${k.subject}\`${F} is called directly by \`${k.object}\`.`;
case 'imports':return k.negated?`\`${k.subject}\` does not import \`${k.object}\`.`:`\`${k.subject}\` imports \`${k.object}\`${k.names&&k.names.length?` (the names ${k.names.join(', ')})`:''}.`;
case 'value_of':return `\`${k.subject}\`${k.scope?` in \`${k.scope}\``:''} is set to \`${k.value}\`.`;
case 'count':{const what=k.relation==='callers'?'direct callers':k.relation==='callees'?'callees defined in this repository':'definitions';return `\`${k.subject}\`${F} has exactly ${k.count} ${what}${k.unit==='call_sites'?', counted as call sites':''}, in non-test code.`;}
case 'changed':return k.negated?`\`${k.subject}\`${k.file?` in \`${k.file}\``:''} did not change between \`${k.base}\` and \`${k.head||'HEAD'}\`.`:`\`${k.subject}\`${k.file?` in \`${k.file}\``:''} changed between \`${k.base}\` and \`${k.head||'HEAD'}\`.`;}};
