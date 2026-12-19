// Playback-only lookup. The camera verifier must see just the actual dictionary.
const cyrillic = {
  а:'a',б:'b',в:'v',г:'g',д:'d',е:'e',ё:'yo',ж:'j',з:'z',и:'i',й:'y',к:'k',л:'l',
  м:'m',н:'n',о:'o',п:'p',р:'r',с:'s',т:'t',у:'u',ф:'f',х:'x',ц:'ts',ч:'ch',
  ш:'sh',ъ:"'",ь:'',э:'e',ю:'yu',я:'ya',ў:"o'",қ:'q',ғ:"g'",ҳ:'h'
};
export function latin(word) {
  return word.toLowerCase().replace(/(^|[аоэуиў])е/g,'$1ye')
    .replace(/[а-яёўқғҳ]/g,c=>cyrillic[c]??c)
    .replace(/[‘’ʻʼ`´]/g,"'").replaceAll('ğ',"g'").replaceAll('ö',"o'").replaceAll('ş','sh');
}
const aliases = new Map([
  ['xayrli kun','assalomu alaykum'], ['xayrli tong','assalomu alaykum'],
  ['xayrli kech','assalomu alaykum'], ['salom alaykum','assalomu alaykum'],
  ['salom','assalomu alaykum'], ['assalom','assalomu alaykum'],
  ['assalomalaykum','assalomu alaykum'], ['assalomu aleykum','assalomu alaykum'],
  ['assalom alaykum','assalomu alaykum'], ['assalom aleykum','assalomu alaykum'],
  ['va alaykum assalom','assalomu alaykum'], ['valaykum assalom','assalomu alaykum'],
  ['alaykum assalom','assalomu alaykum'], ['raxmat','rahmat'], ['tashakkur','rahmat'],
  ['katta rahmat','rahmat'], ['katta raxmat','rahmat'], ['rahmat sizga','rahmat'],
  ['iltmos','iltimos'], ['yordam qiling','yordam bermoq'], ['ko\'mak bering','yordam bermoq'],
  ['yordam bering','yordam bermoq'], ['oching','ochish'], ['yoping','yopish'],
  ['aytib bering','aytmoq'], ['yozib bering','yozmoq'], ['ko\'rsatib bering',"ko'rsatmoq"],
  ['tushuntirib bering','tushuntirmoq'], ['takrorlab bering','takrorlamoq'],
  ['takror ayting','takrorlamoq'], ['qayta ayting','takrorlamoq'], ['yana bir bor ayting','takrorlamoq'],
  ['yana bir marta ayting','takrorlamoq'], ['sotib olish','sotib olmoq'],
  ['suhbatlashmoq','gaplashmoq'], ['suhbat qurmoq','gaplashmoq'],
  ['telefon qilmoq',"qo'ng'iroq qilmoq"], ['qongiroq qilmoq',"qo'ng'iroq qilmoq"],
  ['qong\'iroq qilmoq',"qo'ng'iroq qilmoq"], ['eshityapsizmi','eshitmoq'],
  ['eshitayapsizmi','eshitmoq'],['eshitilayaptimi','eshitmoq'],['eshitilyaptimi','eshitmoq'],
  ['tushunarlimi','tushunmoq'], ['roziman',"rozi bo'lmoq"],
  ['uchrashmoq','uchrashuv'], ['uchrashish','uchrashuv'],
  ['poezd','poyezd'],['dori darmon','dori'],['toshkent','toshkent shahri'],
  ['koprik',"ko'prik"],['kasalxona','shifoxona'],['som',"so'm"],
  ["sog'lig'im","sog'liq"],["sog'lig'ingiz","sog'liq"],
  ['yozib yuboring','yozmoq'], ['qaytarib ayting','takrorlamoq'],
  ['yana bir marta takrorlang','takrorlamoq'], ['qayta takrorlang','takrorlamoq'],
  ['suhbatlashaylik','gaplashmoq'], ['fikr almashmoq','fikr almashish'],
  ['yordam qilmoq','yordam bermoq'], ["ko'mak bermoq",'yordam bermoq'],
  ['rozimiz',"rozi bo'lmoq"],
  ["seni yaxshi ko'raman",'sevmoq'], ["sizni yaxshi ko'raman",'sevmoq'],
  ['ruxsat etmoq','ruxsat bermoq'], ['javob qaytarmoq','javob bermoq'],
  ['yana ayting','takrorlamoq'], ['necha pul','narx'], ['qancha turadi','narx']
]);
const units=['nol','bir','ikki','uch',"to'rt",'besh','olti','yetti','sakkiz',"to'qqiz"];
const tens=['',"o'n",'yigirma',"o'ttiz",'qirq','ellik','oltmish','yetmish','sakson',"to'qson"];
const numerals=new Map();
for(let i=1;i<100;i++){
  const n=[tens[Math.floor(i/10)],i%10?units[i%10]:''].filter(Boolean).join(' ');
  numerals.set(n,String(i));
}
for(let i=1;i<=9;i++)numerals.set(units[i]+' yuz',String(i*100));
// Uzbek marks the final word of a compound number (o‘n ikki + da).
// Use the same form in the amount guard and in clip lookup. Otherwise
// an unavailable amount can quietly turn into its first recorded word.
const magnitudes=new Set(['yuz','ming','million','milliard','trillion']);
function isNumber(word) {
  return numerals.has(word) || /^\d+$/.test(word) || magnitudes.has(word);
}
function numberBase(word) {
  const base=word.replace(/(?:ta)?(?:dagi|gacha|dan|da|ga|ni|ning|mi)$|ta$/,'');
  return isNumber(base) ? base : word;
}
function numeric(phrase) {
  const parts=phrase.match(/^(.+?) (daqiqa|minut|soat|ming|million|milliard)(?:ga|dan|da|ni|lik)?$/);
  const amount=parts?.[1]??phrase;
  const digits=numerals.get(amount) || (amount.match(/^\d+$/) ? amount : '');
  if (!digits) return;
  const magnitude={ming:1e3,million:1e6,milliard:1e9}[parts?.[2]];
  if (parts && !magnitude) return digits+' '+(parts[2]==='soat'?'soat':'daqiqa');
  return String(magnitude ? Number(digits)*magnitude : digits).replace(/\B(?=(\d{3})+(?!\d))/g,' ');
}

// Strip a suffix only when the complete resulting form actually exists.
// Match verbs as a unit, including compounds such as “qo‘ng‘iroq qilmoq”.
// In particular, never use an unconstrained prefix match for an unknown word.
const verbEnding=/(?:yap(?:man|san|ti|miz|siz|tilar)|ayap(?:man|san|ti|miz|siz|tilar)|moqchi(?:man|san|miz|siz|lar)?|moq(?:da(?:man|san|miz|siz|lar)?|chiman)|gan(?:man|san|miz|siz|lar)?|d(?:im|ing|ik|ingiz|ilar|i)|[ay](?:man|san|di|miz|siz|dilar|lik)|ing(?:lar|iz)?|ng(?:lar|iz)?|sin|ish|sh|aylik|ay|sak|ib|gan(?:im|ing|imiz|ingiz|i)(?:dan|da|ga|ni)?)(?:mi)?$/;
const nounEnding=/(?:lar(?:im|ing|i|imiz|ingiz)?|ingiz|imiz|im|ing|si|ni|ning|dan|da|ga|ka|dagi|gacha|danmi)(?:ni|ning|dan|da|ga|dagi|gacha)?$/;
// A final vowel may belong to the stem (ishla+yapman vs bor+ayapman).
const shortEnding=/(?:yap(?:man|san|ti|miz|siz|tilar)|ng(?:lar|iz)?|sh|b)(?:mi)?$/;
const auxiliary=/ (?:ber(?:ing|asizmi)|ol(?:aman|asan|adi|amiz|asiz|asizmi|amanmi|amizmi|yapman|yapsizmi))$/;
function resolve(phrase,words) {
  const lookup=s=>words.get(s) || words.get(aliases.get(s));
  // The recorded clip is labelled “Ertalabgi soat 8_30”. Match normal
  // Uzbek spelling and a zero-padded clock only against actual time clips.
  const clock=phrase.replace(/^ertalabki soat /,'ertalabgi soat ')
    .replace(/\b0?(\d{1,2}):(\d{2})\b/g,'$1 $2');
  let entry=lookup(clock) || words.get(numeric(phrase));
  if (entry) return entry;
  if (phrase.endsWith('mi')) {
    entry=lookup(phrase.slice(0,-2));
    if (entry) return entry;
  }
  // Locative predicates such as “bozordaman” and “Toshkentdamisiz”.
  const place=phrase.replace(/dan?(?:man|san|miz|siz|misan|misiz)(?:mi)?$/,'');
  if (place!==phrase && (entry=lookup(place))) return entry;
  const verb=phrase.replace(auxiliary,'');
  const endings=verb!==phrase ? /(?:ib|b|a|y)$/ : verbEnding;
  for (const suffix of [endings,shortEnding]) {
    const stem=verb.replace(suffix,'');
    if(stem && stem!==verb) {
      entry=lookup(stem+'moq');
      if (entry) return entry;
    }
  }
  // In compound nouns the possessive ending can replace the last -i
  // (qon bosimi → qon bosimim, qon bosimingizni).
  const noun=phrase.replace(nounEnding,'');
  if(noun!==phrase && noun.includes(' ') && /(?:im|ing|imiz|ingiz)/.test(phrase.slice(noun.length))) {
    entry=lookup(noun+'i');
    if(entry)return entry;
  }
  if (phrase.endsWith(' kuni')) {
    const day=phrase.slice(0,-5);
    if(/^(?:dushanba|seshanba|chorshanba|payshanba|juma|shanba|yakshanba)$/.test(day)) return lookup(day);
  }
  if(noun && noun!==phrase && !noun.endsWith('moq')) return lookup(noun);
}

const negative=/^(?:emas(?:man|san|miz|siz|mi)?|yo'q(?:man|san|miz|siz|mi)?|hech|aslo|mumkinmas|kerakmas)$|(?:ma(?:ng(?:lar)?|y(?:man|san|di|miz|siz|dilar)?|yap(?:man|san|ti|miz|siz)|d(?:im|ing|ik|ingiz|ilar|i)|gan(?:man|san|miz|siz)?|slik)|mas(?:man|san|miz|siz)?)(?:mi)?$/;
function negated(token,words) {
  if (negative.test(token)) return true;
  // Keep the negative meaning of conditional and possessive forms intact.
  if (/mas(?:a(?:m|ng|k|ngiz|lar)?|lig(?:i|im|ing|imiz|ingiz)(?:ni|ning|ga|dan|da)?)(?:mi)?$/.test(token)) return true;
  return token.endsWith('ma') && words.has(token.slice(0,-2)+'moq');
}

// Never shorten a spoken amount to a smaller recorded number. Unsupported
// decimals, ranges or magnitudes need the intact caption.
function unknownAmount(keys,words) {
  for(let i=0;i<keys.length;){
    if(keys[i].includes('·'))return true;
    if(!isNumber(keys[i])) {i++; continue;}
    let end=i+1;
    while(end<keys.length && isNumber(keys[end]))end++;
    if(/^(?:yarim|chorak)(?:ta|da|dan|ga|gacha)?$/.test(keys[end]))return true;
    const phrase=keys.slice(i,end).join(' ');
    if(end-i>1 && !words.has(phrase) && !words.has(numeric(phrase))
      && (numerals.has(phrase) || /(?:\d|yuz|ming|million|milliard|trillion)/.test(phrase)))return true;
    i=end;
  }
  return false;
}

const term=/\d+[·:]\d+|[\p{L}\p{N}]+(?:['‘’ʻʼ`´][\p{L}\p{N}]*)*/gu;
function readClause(text,offset) {
  return Array.from(text.matchAll(term),m=>({
    word:latin(m[0]).replace(/([^og])'$/,'$1'),
    start:offset+m.index, end:offset+m.index+m[0].length
  }));
}

// The dictionary's Och and To‘q clips are *colour shades*. In everyday
// speech those words can instead mean hungry, full, or the command “open”.
const colour=/^(?:rang|qizil|qora|oq|ko'k|yashil|sariq|binafsha|jigarrang|kulrang|binafsharang|qaymoqrang)$/;
function contextualKey(words,i) {
  const word=words[i];
  // “Nima gap?” is a greeting, not the dictionary noun “Gap”.
  if(words[i-1]==='nima' && /^gap(?:lar)?$/.test(word))return '';
  if(/^(?:och|to'q)(?:mi)?$/.test(word)) {
    if(colour.test(words[i+1]) || colour.test(words[i-1])) return word;
    if(word==='och' && /^(?:eshik|kitob|deraza|darvoza|oyna|sumka|quti|shisha|qopqoq)ni$/.test(words[i-1]))return 'ochish';
    return '';
  }
  // Qorni och (hungry) must not reduce to qor (snow).
  if(word==='qorni' && /^(?:och|to'q)/.test(words[i+1]))return '';
  // Birga usually means together, except when it completes a time or amount.
  if(word==='birga' && words[i-1]!=='soat' && !tens.includes(words[i-1]))return word;
  return numberBase(word);
}

export function planPhrases(text,{words,maxWords}) {
  const steps=[];
  // Keep exact UTF-16 offsets into the source. A Cyrillic word can change
  // length in the Latin lookup, but subtitles must match the speaker verbatim.
  const segmented=text.replace(/(\d)[.,–-](?=\d)/gu,'$1·');
  for(const part of segmented.matchAll(/[^.!?,;…\n]+[.!?,;…\n]*/gu)){
    const input=readClause(part[0],part.index);
    if(!input.length)continue;
    const clause=[], raw=input.map(item=>item.word);
    const keys=raw.map((_,i)=>contextualKey(raw,i));
    const phrase=keys.join(' ');
    // Preserve an ambiguous “yaxshi ko‘raman” instead of signing “see”.
    const idiom=/\byaxshi ko'ra(?:man|san|siz|miz|di|dilar)(?:mi)?\b/.test(phrase) &&
      !/(?:^| )(?:seni|sizni) yaxshi ko'raman$/.test(phrase);
    const captionOnly=!words.has(phrase) && (idiom || keys.some(word=>negated(word,words)) || unknownAmount(keys,words));
    const max=Math.max(5,maxWords+1);
    let skipped=false;
    if(!captionOnly)for(let i=0;i<input.length;){
      let end=Math.min(input.length,i+max),entry;
      while(end>i) {
        entry=resolve(keys.slice(i,end).join(' '),words);
        if(entry)break;
        end--;
      }
      if(!entry) {skipped=true;i++;continue;}
      const from=input[i].start,to=input[end-1].end;
      clause.push({entry,text:entry.name,kind:'word',from,to});
      i=end;
    }
    if(!clause.length) {
      const from=input[0].start,to=input.at(-1).end;
      clause.push({kind:'text',text:text.slice(from,to),from,to});
    } else if(skipped) {
      // Preserve unmatched qualifiers in a single sentence caption. Never
      // interrupt an utterance with a long sequence of single-letter clips.
      for(const step of clause)step.partial=true;
    }
    clause[0].initial=true;
    const finish=clause.at(-1);
    finish.boundary=/[.!?…\n]\s*$/u.test(part[0])?'sentence':/[,;]\s*$/u.test(part[0])?'pause':'end';
    steps.push(...clause);
  }
  return steps;
}
