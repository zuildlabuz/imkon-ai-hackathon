# Imkon AI uchun o‘zbek imo-ishora manbalari

2026-yil 15-dekabrda tekshirildi.

| Manba | Ochiq tavsif | Imkon AI uchun qaror |
| --- | --- | --- |
| [Surdo AI](https://apps.apple.com/uz/app/surdo-ai/id6769377515) va [Google Play](https://play.google.com/store/apps/details?id=com.ihma.surdoai) | Agentlik kamera orqali tanish, matn va ovozdan 3D ishora, lug‘at va daktil rejimini tavsiflaydi. iOS yangilanishlarida kameraning tayyorlanish holati va ovoz tugmasi ham ko‘rsatilgan. | Kamera tayyorligi, tanilgan so‘zni tasdiqlash va masofadagi brauzerning ijro holati alohida ko‘rsatiladi. |
| [Handex](https://handex.uz/) va [RTSIR ITI](https://airi.uz/ishlab-chiqarish/projects/handex/) | Institut konsepsiyalarni ishora ma’lumotlariga bog‘lash, veb ilova va REST API haqida ma’lumot bergan. [Lug‘at](https://handex.uz/dictionary) va [matn tarjimoni](https://handex.uz/translator) alohida. | Matndan eng uzun mos ibora qidiriladi. Lug‘atni ko‘rish va suhbatga xabar yuborish ajratilgan. Noma’lum so‘z harflanmaydi. |
| [Sharoit Plus](https://imo-ishora.uz/) | Mavzular bo‘yicha videolar, jumladan [tanishuv](https://imo-ishora.uz/dictionary/7-tanisuv) va [kundalik fe’llar](https://imo-ishora.uz/dictionary/20-tez-tez-islatiladigan-sozlar) bor. | Atama va iboralarni solishtirish uchun ishlatildi. Saytdan video to‘plami ko‘chirilmadi. |
| [Surdoway](https://www.surdoway.uz/en/dictionary) va [Remu](https://www.remu.uz/learn/translator/) | Birinchisida kitoblar, ikkinchisida ikki yo‘nalishli tarjima mavjud. [Remu shartlari](https://www.remu.uz/terms/) materiallarni ruxsatsiz ko‘chirishni cheklaydi. | O‘quv manbalari sifatida tekshirildi. Hech biriga suhbat matni yoki kamera yozuvi yuborilmaydi. |

Surdo AI va Handex uchun yuklab olinadigan o‘qitilgan model, ochiq litsenziyali harakat to‘plami yoki yangi ishtirokchilar bo‘yicha e’lon qilingan mustaqil natija topilmadi. Ushbu mahsulotlarning ichki algoritmlari haqida taxmin qilinmadi.

## Kamera uchun mahalliy lug‘at

[Uzbek Sign Language AI](https://github.com/sayfullo1994sm-byte/uzbek-sign-language-ai/tree/2fec9468f37f772b16a35a81cd3cf8d8aa7d15c6) loyihasining [MIT litsenziyasi](public/vision/sign-motion/LICENSE.txt) bilan tarqatilgan koordinatalar ishlatildi. Avval avatar har bir so‘zning birinchi yozuvini olgan. Yangi qidiruv indeksi 1 456 ta nom bo‘yicha jami 1 556 ta harakat yozuvini, jumladan «Bozor»ning ikkita namunasini saqlaydi. 1 374 ta nomda bittadan namuna bor. Indeksda alifbo ham bor, kamera orqali so‘z qidirishda takroriy harf yozuvlari chetga olinadi.

Bir xil ishoraning bir necha ijrosi uchun eng yaqin yozuv olinadi. Taqqoslashda ikki bilak va har bir qo‘ldagi beshta barmoq uchining yelkaga nisbatan joylashuvi 24 ta vaqt nuqtasida tekshiriladi. DTW vaqt bo‘yicha kichik farqlarni hisobga oladi. Eng yaqin nomga masofa 0,12 dan oshmasligi va keyingi boshqa nomdan kamida 0,025 farq qilishi kerak. Faqat lug‘atga tayangan taklif uchun chegara 0,09. Bunday taklif faqat foydalanuvchi tasdiqlasa ovozga aylanadi. Model va lug‘at kelishmasa ham tasdiq kerak. Indeks yuklanmasa ikkala neyron model mustaqil ishlashda davom etadi.

Indeksni qayta yaratish uchun yuqoridagi versiya va NumPy kerak.

```sh
python3 scripts/pack-camera-dictionary.py /path/to/uzbek-sign-language-ai
node --test src/uzsl.test.mjs
```

[UzSLR-50](https://github.com/akkomron/uzslr-isolated-dynamic) alohida kichik model sifatida ishlaydi. Avatarning qidiruvi ikkala manbadagi namunalardan foydalanadi. «Och» va «To‘q» rang tusini bildirganligi sababli kontekstsiz namuna sifatida berilmaydi. Natijada 1 466 ta so‘z va iborani ko‘rish mumkin. Tarjimon namunasini ochish chatga xabar yubormaydi.

### UzSLR bo‘yicha 38 ta qo‘shimcha tekshiruv

Asosiy lug‘atga kirmagan 38 ta ishora uchun [UzSLR videolaridan](https://github.com/akkomron/uzslr-isolated-dynamic/tree/23c8bdcac9fedde497626656d3656e8ff7477208/web_app/sign_videos) alohida `uzslr-camera.bin` fayli tayyorlandi. [Manba ro‘yxatida](public/vision/sign-motion/uzslr-motion.json) har bir videoning SHA-256 qiymati va kelib chiqishi ko‘rsatilgan. Videolarda bitta ishtirokchining harakati MusePose orqali qayta tasvirlangan. Muallif [Hugging Face sahifasida](https://huggingface.co/spaces/akkomron/uzslr/blob/main/README.md) MIT litsenziyasini ko‘rsatgan. GitHub omborida videolar uchun alohida litsenziya topilmadi.

MediaPipe Holistic 770 × 436 o‘lchamdagi asl rangli videolardan qo‘l nuqtalarini ajratdi. Avatarga mo‘ljallangan tuzatilgan harakatlar bu faylga kiritilmagan. Har bir ishoradan qo‘l ko‘ringan 24 ta vaqt nuqtasi olindi. Ko‘rinmagan qo‘lning koordinatalari nol bilan belgilandi. Jami 912 nuqtaning 741 tasida ikkala qo‘l ham ko‘ringan. Jonli kamera va namunalardagi vertikal masofalar 16:9 nisbatiga moslanadi. Shu orqali telefon tik tutilganda ham qo‘lning yelkaga nisbatan balandligi saqlanadi.

Bu namuna mustaqil so‘z taklif qilmaydi. Asosiy lug‘at yuklanib, mos so‘z topilmasa va keng model boshqa javob bermasa, UzSLR taklifi tekshiriladi. Avtomatik ovoz uchun to‘liq harakat hamda markazdagi 24 kadrda bir xil so‘z kamida 0,95 ball olishi, ikkala tekshiruvda ham qo‘l harakati shu so‘zga mos kelishi kerak. Geometrik tekshiruvda to‘liq va markaziy namunalar bir nomga birlashtiriladi. Masofa chegarasi 0,12, keyingi nomdan talab qilinadigan eng kichik farq 0,025.

Qayta yaratish uchun [avatar faylini yig‘ish dasturidagi](scripts/pack-uzslr-motion.py) Python kutubxonalari va yuqoridagi versiyaning rangli videolari kerak.

```sh
python3 scripts/pack-uzslr-camera.py /path/to/web_app/sign_videos
node --test src/uzsl.test.mjs
```

57 bo‘lakdagi qo‘l ko‘ringan kadrlarda alohida geometrik tekshiruv «Assalomu alaykum», «Iltimos», «Kitob» va «Quyon»ni ikkala vaqt oralig‘ida ham mos deb topdi. To‘rttalasi ham namuna olingan manbadan. Mustaqil dars bo‘laklarida qo‘shimcha moslik topilmadi. Bu natija neyron model yoki avtomatik ovozning boshqa ishtirokchilardagi aniqligini o‘lchamaydi.

## Sinov natijalari

[57 bo‘lak manbalari](evaluation/uzsl.json) bilan bir xil kirishlarda faqat masofani hisoblash sinovi bo‘yicha 8 to‘g‘ri, 1 xato («Kuz» o‘rniga «Sentabr») va 48 javobsiz natija chiqdi. Shu sabab faqat shu usulga tayangan ovoz avtomatik berilmaydi. Ikkala model va qo‘shimcha tekshiruvlar bilan 15 to‘g‘ri, 6 xato taklif, 36 javobsiz natija va avtomatik ovozda 8 to‘g‘ri, 0 xato qayd etildi. Xuddi shu kliplar 9 ta vaqt nuqtasidan qayta tanlanganda 6 to‘g‘ri avtomatik ovoz, 0 xato bo‘ldi. Barcha avtomatik natijalar lug‘at manbasidagi videolardan olingan. Mustaqil darslarda 34 bo‘lakdan faqat bittasida taklif to‘g‘ri chiqdi.

Bitta 3,04 soniyali «Assalomu alaykum. Iltimos, kitobni oching» audioyozuvi o‘z holida va ikki xil sun’iy shovqin bilan (+20 dB va +10 dB signal/shovqin) ElevenLabs xizmatiga yuborildi. Uchalasida ham so‘zlar to‘g‘ri qaytdi. Bu bitta yozuv bo‘yicha tekshiruv. Odamlarning erkin suhbati va jismoniy quloqchinlarda tushunarlilik hali o‘lchanmagan.

Keyingi sifat o‘lchovida har bir ijrochi faqat bitta guruhda, ya’ni o‘qitish yoki alohida sinovda qatnashishi kerak. So‘zma-so‘z tanish, butun gapning mazmuni, javobsiz holatlar, noto‘g‘ri avtomatik ovoz va ovoz eshitilguncha o‘tgan vaqt alohida o‘lchanadi.

### Olti brauzerda davomli suhbat

Besh daqiqalik tekshiruv uchun [sinov skripti](scripts/test-live-pairs.mjs) va [ishga tushirish tartibi](PRODUCTION.md) qo‘shildi. 2026-yil 15-dekabrda uchta alohida juftlik 303 soniya davomida suhbatlashdi. Har bir xonada ikkita brauzerning 21 tadan xabari bir xil tartibda va tegishli muallif bilan aks etdi. Ishtirokchilar ovozi uchun yozuv uch xil shovqin darajasida ishlatildi. Ishora xabarlari bu sinovda kamera tasniflagichidan keyingi bosqichga berildi. Jami 30 ta ijro tasdig‘i qaytdi. Ovozning brauzerda tugashi inson karnayni eshitganini kafolatlamaydi.

Birinchi sinovda oltita nutq navbatidan uchtasida matn to‘liq mos keldi. Qolgan uchtasida oxirgi «oching» so‘zi «ochi» bo‘lib qoldi. Shu sabab avtomatik sinovning to‘liq matn talabi bajarilmadi. Bunga faqat shovqin sabab bo‘lganini tasdiqlovchi dalil yo‘q. Yozuv alohida 32 va 64 kbit/s formatlarda tekshirilganda ikkala holatda ham to‘liq qaytdi. To‘liq chiqmagan so‘zni taxmin asosida almashtirmaymiz.

Alohida kamera sinovida lug‘atdan «китоб» qidirilib, chatga yozmasdan ko‘rsatildi. «Metro» videosidan model taklif qilgan so‘z qo‘lda tasdiqlandi. Suhbatdoshning brauzeri ovozni 0,88 soniya ijro etdi. Teskari tomonda «Bozor» yozuvi nutqdan matnga va avatar ishorasiga aylandi. Sinov kompyuter yuklamasi yuqori paytda bajarildi. «Metro» uchun taklifni kutish taxminan 22 soniya bo‘ldi. Bu tezlik erkin suhbat uchun yetarli emas.

Birinchi sinovda mustaqil hisoblagich audio elementini sahifa ichidan qidirganligi uchun noto‘g‘ri nol ko‘rsatdi. Hisoblagich endi har bir ijro tugashini bevosita audio elementida tekshiradi. 113 soniyali takroriy sinovda 30 ta audioning barchasi brauzerda yakunlandi va 30 ta tasdiq qaytdi. Har bir xonadagi 21 ta xabar to‘g‘ri muallifga tegishli edi. Oltita nutq navbatidan beshtasi kutilgan matnga mos tushdi. Bitta matn mos kelmagani sababli sinov muvaffaqiyatsiz qaytdi.
