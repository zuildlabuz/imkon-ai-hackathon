// Descriptive Uzbek labels, not claims of translation from Uzbek Sign Language.
export const gestureLabels={
 Open_Palm:'Ochiq kaft.',
 Closed_Fist:'Musht.',
 Thumb_Up:'Bosh barmoq yuqoriga ko‘tarilgan.',
 Thumb_Down:'Bosh barmoq pastga qaratilgan.',
 Pointing_Up:'Ko‘rsatkich barmoq yuqoriga ko‘tarilgan.',
 Victory:'Ikki barmoq ko‘tarilgan.',
 ILoveYou:'Bosh, ko‘rsatkich va jimjiloq barmoqlar ko‘tarilgan.'
};
export function createGestureGate(){let name='',since=0,lastName='',lastSpoken=-Infinity,absentSince=0;return (category,score,now)=>{if(!gestureLabels[category]||score<.8){name='';if(!absentSince)absentSince=now;if(now-absentSince>2000)lastName='';return null;}absentSince=0;if(category!==name){name=category;since=now;return null;}if(now-since<900||now-lastSpoken<6000||lastName===name)return null;lastSpoken=now;lastName=name;return gestureLabels[name];};}
