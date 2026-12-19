// Keep long turns in order, within both room and read-aloud limits. Prefer
// a sentence end to a word boundary, and never split a UTF-16 surrogate pair.
export function speechParts(text) {
  const parts=[];
  let rest=text.trim();
  while (rest.length>1000) {
    const prefix=rest.slice(0,1001);
    const sentence=Array.from(prefix.matchAll(/[.!?…]\s/gu)).at(-1);
    let end=sentence && sentence.index>=499 ? sentence.index+1 : prefix.lastIndexOf(' ');
    if (end<500) end=1000;
    if (/[\uD800-\uDBFF]/.test(rest[end-1])) end--;
    parts.push(rest.slice(0,end).trimEnd());
    rest=rest.slice(end).trimStart();
  }
  if (rest) parts.push(rest);
  return parts;
}
