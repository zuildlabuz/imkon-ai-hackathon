// Apply only to a complete TinyASR turn. A greeting and an adjacent question
// must corroborate one another. Never infer a word from a test prompt.
// Preserve the rest of the sentence, including names and subsequent clauses.
const greeting=/(^|[\s,;])((nima)[ \t]*g['‘’ʻʼ]?[ao][pq]|salom|assalomu alaykum)(,?[ \t]+)((?:tuzu[kv]|yaxshi)mi(?:siz(?:lar)?|san))([.?!]?)(?=$|[\s,;!?])/giu;

export function repairGreeting(text) {
  return text.replace(greeting,(original,before,opening,nima,space,question,end,offset)=>{
    const split=nima && !/^nima[ \t]+gap$/iu.test(opening);
    const fixed=question.replace(/v/iu,v=>v==='V'?'K':'k');
    if (!split && fixed===question) return original;
    const hello=split ? nima+(nima==='NIMA'?' GAP':' gap') : opening;
    const terminal=end==='.' || (!end && offset+original.length===text.length) ? '?' : end;
    return before+hello+(space.startsWith(',')?space:', ')+fixed+terminal;
  });
}
