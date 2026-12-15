# O‘zbek imo-ishora tili bo‘yicha mahalliy sinov

2026-yil 15-dekabr. Ikki model ham lug‘atdan tashqaridagi tabiiy suhbatda ko‘p so‘zlarni o‘tkazib yubordi. Keng lug‘atli BiGRU o‘z manbasiga yaqin 12 ta klipning 11 tasini to‘g‘ri taniydi. Boshqa manbadan olingan 34 ta dars bo‘lagida ikkala model birgalikda bitta so‘zni to‘g‘ri topdi. Mahalliy ilovada taklifni tekshirish, gapni tuzatish va ishorani qayta ko‘rsatish shuning uchun suhbatning bir qismidir.

## Ikki yo‘nalishli suhbat sinovi

Uchta alohida xonada bittadan ishora va ovoz ishtirokchisi 300 soniya davomida xabar almashdi. Har bir xonada bitta aloqa uzilib, qayta tiklandi. Server 63 ta nutq, 60 ta ishora va 60 ta matn xabarini qabul qildi. 363 ta nusxa darhol, uchtasi qayta ulanishda yetib bordi. Xonalarga boshqa xonaning ruxsati bilan kirish rad etildi. Ijro tasdiqlari sun’iy yuborildi. Bu tekshiruvda haqiqiy nutq, eshitish yoki tarjimaning ma’nosi baholanmadi. 300 soniya faqat sinov davomiyligi.

Kichraytirilgan (48 foiz), xiralashtirilgan (0,8 px) va yorqinligi pasaytirilgan (41 foiz) ikkita yozuvdan 15 tadan kadr tekshirildi. «Bozor» yozuvida ikkala qo‘l eski va yangi holatda ham 15 kadrda topildi. «Kitob»da ikkala qo‘l kuzatilgan kadrlar 8 tadan 9 taga oshdi, kamida bitta qo‘l topilgan kadrlar 14 tadan 12 taga tushdi. Bu qisqa namuna uzoq masofa yoki yomon kamera uchun kafolat bermaydi.

## Microsoft Rocketbox modelining kadr tekshiruvi

Ilova [Business Female 01](public/vision/avatar/SOURCE.md) modelini beldan yuqori ko‘rsatadi. Pastga tushgan qo‘llar ko‘rinishi uchun tananing bel qismi asta-sekin shaffoflashadi. [MIT litsenziyasi](public/vision/avatar/LICENSE.txt) model bilan birga tarqatiladi.

`node scripts/check-sign-frames.mjs --full` buyrug‘i 1 456 ta asosiy va 38 ta qo‘shimcha harakatning har bir yozilgan kadrini hamda ketma-ket ikki kadr orasidagi o‘rta holatni tekshiradi. Bosh tepasi, bilak, barmoq bo‘g‘imlari va hisoblangan barmoq uchlarining kadrga sig‘ishi o‘lchanadi. Qo‘llar bir-birini to‘sib qo‘yishi yoki ishoraning ma’nosi to‘g‘ri yetkazilishi bu sinovda baholanmaydi.

Yakuniy modelda 1 494 ta harakatning 125 178 ta holati tekshirildi. Yaroqsiz koordinatalar va kadrdan chiqqan bosh yoki qo‘l nuqtalari soni nolga teng. [Model sinovlari](src/sign-face.test.mjs) ikkala qovoq bilan kipriklarning birga yumilishini, «Rahmat» ishorasida qosh va ko‘z harakatlari yozuv vaqtiga mos kelishini hamda 30 ta barmoq bo‘g‘imining modelga ulanganini tekshiradi.

Har bir kadrdagi 65 ta nuqtadan 14 tasi qosh va qovoqlarga tegishli. [Yuz harakatini hisoblash kodi](src/sign-expression.js) 51–64-indekslardagi nuqtalardan foydalanadi. Lab va qorachiqlar yozilmagan. Modelda yuzni boshqarish uchun 52 ta parametr mavjudligi har bir ishorada barcha ifodalar yozilganini anglatmaydi. Yuz ifodalarining tilga mosligini o‘zbek imo-ishora tili foydalanuvchilari bilan tekshirish kerak.

### Avvalgi modellar bo‘yicha natijalar

Avvalgi Avaturn va MPFB modellari alohida sinalgan. Har birida 1 494 ta harakatning 125 178 ta holatida bosh tepasi, bilaklar va hisoblangan barmoq uchlari kadrda qolgan. Bu o‘lchovlar faqat o‘sha modellarga tegishli.

Xona sinovida yozib olingan «Assalomu alaykum. Iltimos, kitobni oching» nutqi matnga va to‘rt qismli ishoraga aylandi. «Bozor» videosi birinchi urinishda tanilmadi. Takroriy sinovda so‘z tasdiqlangach boshqa brauzerda AI ovozida ijro etildi. Bu ikki misol yozib olingan namunalar bilan bajarildi.

## Avvalgi jonli suhbat va 3D ijro tekshiruvi

- Pastdagi jadval avvalgi ikkinchi tekshiruvga tegishli. Yangilangan tekshiruv 32 kadrning 4–27 oralig‘ini qayta tanlaydi va geometrik tekshiruv uchun to‘liq yozuvni saqlaydi. Shu 57 bo‘lakda 8 ta to‘g‘ri avtomatik javob, 0 ta xato va 49 ta javobsiz holat kuzatildi. Qo‘shilgan javob «likopcha» lug‘at namunasida chiqdi. Mustaqil darslarda avtomatik javob kuzatilmadi. Bu kichik to‘plam real suhbatdagi aniqlikni baholashga yetmaydi.
- Mahalliy Chrome sinovida «Bozor» yozuvi kamera oqimiga uzatildi. So‘z tasdiqlangach, haqiqiy ovoz xizmati MP3 yubordi va brauzer 0,8 soniya ijro etdi. Avval yozib olingan «Assalomu alaykum. Iltimos, kitobni oching» gapi mikrofon oqimi orqali o‘tdi va to‘rtta 3D ishoraga ajraldi. Jismoniy qurilmalarda ikki kishi bilan jonli sinov hali o‘tkazilmagan.
- 1 456 ta asosiy harakatning 62 120 kadrida qo‘l va barmoqlarning hisoblangan nuqtalari ko‘rinadigan maydonga sig‘di. 38 ta qo‘shimcha harakat faqat ijro uchun ishlatiladi. «Ko‘prik», «stakan», «toza» va «turish» uchun video namuna qoldi. Kadr tekshiruvi ma’no, mimika yoki barmoq shakllarini mutaxassis baholashi o‘rnini bosmaydi.

## Modellarni solishtirish

Har bir katak **to‘g‘ri / xato / javobsiz** tartibida. «Taklif» kamera foydalanuvchisiga ko‘rsatiladigan tanlov. «Avtomatik ovoz» o‘sha tanlov qo‘shimcha tekshiruvlardan o‘tgandagi natija.

| Video manbasi | Bo‘lak | UzSLR-50 | BiGRU-1456 | Eng yaqin harakat namunasi | Taklif | Avtomatik ovoz |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| imo-ishora.uz lug‘at videolari | 12 | 0 / 1 / 11 | 11 / 0 / 1 | 7 / 1 / 4 | 11 / 0 / 1 | 7 / 0 / 5 |
| UzSLR muallifining namunalari | 11 | 3 / 1 / 7 | 0 / 1 / 10 | 0 / 0 / 11 | 3 / 1 / 7 | 0 / 0 / 11 |
| Mehrli Qo‘llar, ranglar | 12 | 0 / 3 / 9 | 0 / 0 / 12 | 0 / 0 / 12 | 0 / 3 / 9 | 0 / 0 / 12 |
| Mehrli Qo‘llar, tabiat | 22 | 1 / 1 / 20 | 0 / 1 / 21 | 0 / 0 / 22 | 1 / 2 / 19 | 0 / 0 / 22 |

Lug‘at videolari BiGRU uchun ishlatilgan materiallar bilan bir manbadan. UzSLR namunalari ham o‘sha model muallifidan. Bu 23 klip modelni ulash va o‘z manbasida ishlashini tekshiradi. Boshqa ikki darsdagi yorliqlar videoning o‘zidagi yozuvdan, bashoratlarga qaramasdan o‘qildi. Ijrochilarning o‘quv to‘plamidagi odamlar bilan aynan bir yoki boshqa shaxs ekanini tekshiradigan ro‘yxat mavjud emas. [Lug‘at](https://imo-ishora.uz/) · [UzSLR](https://github.com/akkomron/uzslr-isolated-dynamic) · [Ranglar darsi](https://t.me/imoishora/48) · [Tabiat darsi](https://t.me/imoishora/56).

Lug‘at yozuvining dastlabki 55 foizi asosiy ishorani o‘z ichiga oladi. Shu qismdan, UzSLR misollarida esa butun klipdan 32 ta kadr olindi. Darslarda ekrandagi har bir so‘zning vaqt oralig‘i alohida baholandi. Katta-kichik harf, tutuq belgilari va so‘z ajratgichlari tenglashtirildi. Sinonimlarga qo‘lda ball berilmadi. 34 ta yozuvdan 11 tasi modellar lug‘atida aynan shu nom bilan bor edi. Yagona to‘g‘ri taklif «qor» bo‘ldi. Masalan, «bulut» uchun «quyon» taklif qilindi. Avtomatik ovoz 34 bo‘lakning barchasida jim qoldi.

Oddiy geometrik usul 1 456 namuna bilan ikki qo‘lning joylashuvi va harakatini vaqt bo‘yicha solishtirdi. Darslarda u javob bermadi, lug‘atdagi «kuz»ni esa «Sentabr» deb tanladi. Shu sabab ilovada ikki neyron model taklif beradi. Geometrik moslik taklif qilingan so‘zni qo‘shimcha tekshirishga xizmat qiladi. [To‘liq natijalar, vaqtlar, manba manzillari va SHA-256](evaluation/uzsl.json).

## Uzun videolar

| Yozuv | Davomiylik | Tahlil qilingan kadr | Vaqt belgilari |
| --- | ---: | ---: | ---: |
| Ranglar darsi | 56,7 s | 567 | 1 |
| Tabiat darsi | 88,5 s | 886 | 2 |
| Yangilik, butun kadr | 117,5 s | 1 175 | 0 |
| Ayni yangilik, pastki o‘ngdagi tarjimon | 117,5 s | 1 175 | 3 |
| 7 xil ommaviy lavhadan yig‘ilgan bitta yozuv | 13 daq 43,9 s | 8 239 | 15 |

Uzun faylda har lavha bir marta ishlatilgan. 10 kadr/soniya tezlikda yakuniy namuna 823,8-soniyada o‘qildi. Barcha kadrlar mahalliy MediaPipe Holistic’dan, harakat oynalari ilova ishlatadigan JavaScript va ikkala WASM modelidan o‘tkazildi. Vaqt belgisi videoning qayerini qayta ko‘rish kerakligini ko‘rsatadi. Yangilik va yig‘ma yozuv uchun mutaxassis tasdiqlagan vaqtli tarjima yo‘q. Ularning belgilariga to‘g‘rilik bali berilmadi. [Yangilik yozuvi](https://t.me/imoishora/133) · [Yettita lavhaning manbalari](evaluation/uzsl.json).

## Suhbatda foydalanuvchi ko‘radigan natija

- UzSLR-50 yuz va qo‘l nuqtalarini 32 kadrda ko‘radi. Kengroq BiGRU tana, qo‘llar va qosh atrofi nuqtalarini 60 qadamda tahlil qiladi. Ikkisi ham mahalliy WASM’da ishlaydi. Ko‘rsatiladigan so‘z uchun model balli kamida 0,85, eng yaqin ikki variant orasidagi farq kamida 0,25 bo‘lishi kerak. Bu mezonlar amaliy aniqlik foizini bildirmaydi. [UzSLR-50](https://github.com/akkomron/uzslr-isolated-dynamic/tree/23c8bdcac9fedde497626656d3656e8ff7477208) · [BiGRU va uning harakat namunalari](https://github.com/sayfullo1994sm-byte/uzbek-sign-language-ai/tree/2fec9468f37f772b16a35a81cd3cf8d8aa7d15c6).
- Avtomatik ovoz uchun asl va chetlari qisqartirilgan ikki vaqt oralig‘ida bir xil so‘z kamida 0,95 ball olishi kerak. Bundan tashqari, ikkala model ikkala oraliqda kelishishi yoki qo‘llarning harakati shu so‘zning yozilgan namunasiga mos tushishi kerak. Geometrik mezon yelka kengligiga nisbatan 0,12 va vaqt bo‘yicha DTW tekislashidan foydalanadi.
- Teskari yo‘nalishda gap matnga aylanadi, keyin lug‘atdagi ibora yoki so‘z ijro etiladi. 1 456 ta harakat yozuvi va UzSLR’dan qo‘shimcha namoyishlar qurilmada saqlanadi. So‘z topilmaganda uning asl yozuvi saqlanadi. Gapning asl matni doim ko‘rinadi. Tabiiy imo-ishora sintaksisi, mimika va talaffuzga mos tushunarlilik o‘zbek imo-ishora tili foydalanuvchilari bilan hali baholanmagan.
- Mahalliy Chrome tekshiruvida oldindan yozilgan o‘zbekcha ovoz mikrofon oqimiga uzatildi. «Assalomu alaykum. Iltimos, kitobni oching» matnga aylandi va ishora ijrosi boshlandi. So‘zlar chala tushgan yozuv ham kuzatildi. «Bozor» lug‘at videosi ilovada to‘g‘ri belgilandi va vaqt belgisidan haqiqiy o‘zbekcha ovoz chiqdi. Alohida sinovning bitta jonli sessiyasida oldindan yozilgan «Bozor» ishorasi kamerada tanildi, tasdiqdan so‘ng 12 581 bayt MP3 ovoz qaytdi va keyingi og‘zaki javob («Assalomu alaykum. Iltimos, kitobni oching») matn hamda ishorada ko‘rindi. Qisqa salomlashish videosi bo‘yicha ayrim urinishlar javobsiz qoldi. «Bahor» videosida to‘g‘ri so‘z yonida «Qadrdon» degan qo‘shimcha xato taklif ham chiqdi. Telefon kengligida (390 px) ishorali javob kamera tepasida ko‘rindi, asosiy tugmalar balandligi 44–56 px bo‘ldi.
- Tanaffusdan keyin aytilgan ikkinchi gap birinchi so‘rov tugashini kutib navbatda saqlanishi, ovoz ijrosining mikrofonga qaytmasligi, tanlovni tasdiqlash, takroriy ovozni cheklash va qurilmalarni to‘xtatish regressiya testlarida tekshirildi. Mahalliy server bir daqiqada eng ko‘pi 8 ta nutqni tanish, 12 ta ovoz yaratish so‘roviga ruxsat beradi. Nutq navbati mahalliy limitning kutish vaqtini hisobga oladi. Ikki ishora orasida qo‘llar kadrda qoladigan pauza ham alohida sinovdan o‘tkazildi. Yuzma-yuz ikki kishi bilan suhbatdagi aniqlik, tushunarlilik va javob vaqti hali o‘lchanmagan.

## Natijani takrorlash

Node bog‘liqliklari `npm ci` bilan o‘rnatiladi. Video qayta ishlanadigan alohida Python muhitida `mediapipe==0.10.21`, `numpy==1.26.4` va OpenCV kerak. Quyidagi buyruqlar ko‘rsatilgan ommaviy ranglar darsining mahalliy faylini baholaydi.

```sh
python scripts/extract-sign-frames.py ranglar.mp4 ranglar.jsonl
node scripts/evaluate-sign-recording.mjs ranglar.jsonl --recording lesson-48
```

`--recording` tushirib qoldirilsa, butun videoda erkin izlash bajariladi. O‘z belgilaringiz uchun `--annotations belgi.json` qabul qilinadi. Har bir JSON massiv elementi `startSec`, `endSec`, `expected` maydonlarini oladi. Tarjimon burchakda turgan lavha uchun nuqtalarni ajratishda `--region right` yoki `--region left` ishlating. JSONL fayllarida harakat nuqtalari bor. Baholash hisobotida manbalar va natijalar saqlangan.

Mahalliy ONNX va harakat paketlarini qayta tayyorlash skriptlari `scripts/export-wide-uzsl.py` va `scripts/pack-sign-motion.py`. Keng model muallifining MIT litsenziyasi fayllar bilan birga berilgan. O‘zbek imo-ishorasining 500 dan ortiq belgisi bo‘yicha boshqa tadqiqot ham ko‘rib chiqildi. Unda xususiy korpus ishlatilgani sabab ushbu ilovadagi mustaqil taqqoslash uchun biz uning e’lon qilingan foizini ishlatmadik. [Litsenziya](public/vision/sign-motion/LICENSE.txt) · [CNN-LSTM va Squeezeformer tadqiqoti](https://www.ist-journal.uz/index.php/IST/article/view/1202).
