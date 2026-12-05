// Eligibility matching only. Never use a matching name as authentication or
// authorization to read/update an existing player's private records.
// Supply a private, independently reviewed roster at the future integration boundary.
const greek = Object.freeze({α:'a',β:'v',γ:'g',δ:'d',ε:'e',ζ:'z',η:'i',θ:'th',ι:'i',κ:'k',λ:'l',μ:'m',ν:'n',ξ:'x',ο:'o',π:'p',ρ:'r',σ:'s',ς:'s',τ:'t',υ:'y',φ:'f',χ:'ch',ψ:'ps',ω:'o'});
const digraphs = Object.freeze({ου:'ou',αι:'ai',ει:'ei',οι:'oi',υι:'yi',γγ:'ng',γκ:'gk',μπ:'mp',ντ:'nt',τσ:'ts',τζ:'tz'});
export function normalizeParticipantName(value) {
  if(typeof value !== 'string' || value.length > 192 || /[\p{Cc}\p{Cf}]/u.test(value)) return null;
  const normalized=value.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/ς/g,'σ').trim();
  if(!normalized || !/^[\p{Script=Greek}\p{Script=Latin} .'’\-]+$/u.test(normalized)) return null;
  const words=normalized.replace(/[.'’\-]/g,' ').split(/ +/).filter(Boolean);
  if(words.length<2 || words.length>8) return null;
  const roman=words.map(word=>{
    let result='';
    for(let i=0;i<word.length;i++){
      const pair=word.slice(i,i+2);
      if(Object.hasOwn(digraphs,pair)){result+=digraphs[pair];i++;continue}
      const ch=word[i];
      if(Object.hasOwn(greek,ch)) result+=greek[ch];
      else if(/^[a-z]$/.test(ch)) result+=ch;
      else return null;
    }
    return result;
  });
  if(roman.some(w=>!w || w.length>96))return null;
  // Accept first/last order and explicitly reviewed multi-token permutations.
  // Never perform fuzzy, substring, initial-only or nearest-name matching.
  return roman.sort().join(' ');
}
export function createParticipantNameMatcher(roster) {
  if(!Array.isArray(roster) || roster.length===0)throw new TypeError('Invalid private roster');
  const ids=new Set(), index=new Map();
  for(const entry of roster){
    if(!entry || typeof entry.id!=='string' || !entry.id || ids.has(entry.id) || typeof entry.name!=='string' || (entry.aliases!==undefined&&!Array.isArray(entry.aliases)))throw new TypeError('Invalid roster entry');
    ids.add(entry.id);
    for(const alias of [entry.name,...(entry.aliases??[])]){
      const key=normalizeParticipantName(alias);
      if(!key)throw new TypeError('Invalid roster name or alias');
      const prior=index.get(key);
      // A collision is permanently ambiguous, even if a third alias repeats it.
      if(index.has(key) && prior!==entry.id)index.set(key,null);
      else if(!index.has(key))index.set(key,entry.id);
    }
  }
  return value=>{
    const key=normalizeParticipantName(value);
    if(!key||!index.has(key))return {status:'not_matched'};
    const id=index.get(key);
    return id===null?{status:'ambiguous'}:{status:'matched',participantId:id};
  };
}
