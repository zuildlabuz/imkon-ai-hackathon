const units=['nol','bir','ikki','uch','to‘rt','besh','olti','yetti','sakkiz','to‘qqiz'];
const tens=['','o‘n','yigirma'];

function hourWords(hour) {
  if(hour<10) return units[hour];
  const base=tens[Math.floor(hour/10)];
  return hour%10 ? base+' '+units[hour%10] : base;
}

// Keep bare ratios, scores and timestamps intact. Only expand a half hour
// explicitly introduced by “soat”, with an optional complete case ending.
const halfHour=/(^|[\s("«“])(soat)[ \t]+([01]?\d|2[0-3]):30(?:[ \t]*-?(dan|da|ga))?(?=$|\s|[!?;…)"»”]|[.,](?!\d))/giu;

export function expandSpokenClock(text) {
  return text.replace(halfHour,(match,before,cue,hour,ending='',start)=>{
    const rest=text.slice(start+match.length);
    if(/^[ \t]*(?:[-–—/+:][ \t]*\d|\d{1,2}:\d{2})/u.test(rest)) return match;
    return before+cue+' '+hourWords(Number(hour))+' yarim'+ending.toLowerCase();
  });
}
