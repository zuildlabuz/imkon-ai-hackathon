# Imkon AI

Imkon AI bir qurilmada yoki bir tarmoqdagi alohida qurilmalarda o‘zbekcha suhbatlashishga yordam beradi. Kamera alohida ishorani matn va ovozga aylantiradi. Suhbatdoshning og‘zaki javobi matnda chiqadi va ilova unga mos ishoralarni ijro etadi. Erkin, uzluksiz imo-ishora nutqini tanish sifati hozircha cheklangan. 34 ta mustaqil dars bo‘lagida ikki model birgalikda 1 ta so‘zni to‘g‘ri topdi. [Sinov natijalari va manbalar](SIGN-EVALUATION.md).

## Mahalliy ishga tushirish

```sh
npm ci
npm run dev
```

[Mahalliy ilovani ochish](http://127.0.0.1:4178). Hisob va ElevenLabs uchun server sozlamalarini loyiha ildizidagi `.env.local` faylida saqlang. Nomlar [.env.example](.env.example) faylida berilgan. `ACCOUNT_PASSWORD_SHA256` parolning UTF-8 baytlaridan olingan SHA-256 hex qiymatini oladi. `SESSION_SECRET` uchun mustaqil tasodifiy qiymat ishlating. Lokal server ham, tayyor yig‘ilmani ko‘rsatuvchi `npm run preview` ham autentifikatsiyalangan Worker API orqali ishlaydi.

## O‘zbekcha nutqni matnga aylantirish

Brauzer odatda [TinyASR](https://github.com/dkaraush/tinyasr) modelini ishlatadi. Birinchi `npm run dev` yoki `npm run build` GitHub’dan taxminan 38 MB yuklaydi va SHA-256 qiymatlarini tekshiradi. Keyingi ishga tushirishlarda `public/tinyasr/` ichidagi tekshirilgan nusxa ishlatiladi. Shu fayllar bilan nutqni tanish uchun internet yoki ElevenLabs kaliti talab qilinmaydi.

Mikrofonni yoqing va o‘zbekcha gapiring. Birinchi ruxsatdan so‘ng model alohida Web Worker ichida tayyorlanadi. Gap oxiridagi tanaffusdan so‘ng brauzer yozuvni 16 kHz mono shaklida `uz-Latn` rejimiga beradi. TinyASR va Silero VAD natijasi chat va ishora tarjimoniga uzatiladi. Jonli suhbatda AudioWorklet mavjud bo‘lsa, brauzer siqilmagan audioni oladi. Silero VAD alohida ishchi oqimda 32 ms ovoz bo‘laklarini ketma-ket baholaydi. Nutq boshi aniqlanganda oldingi 400 ms ham yozuvga qo‘shiladi. Qisqa tanaffuslar gapni bo‘lmaydi. Kuchli va barqaror fon shovqinini kamaytirish filtri TinyASR uchun ishlaydi. Xonadagi jonli ovozga ta’sir qilmaydi. Silero ishchi oqimi ishga tushmasa, ilova nutqni ovoz darajasi bo‘yicha ajratadi. AudioWorklet ishlamasa, brauzer MediaRecorder orqali yozadi.

[Lokal mikrofon sinovi](http://127.0.0.1:4178/?speechDebug=1&speechCheck=1) hisobga kirgach ishlaydi. Har bir gap uchun aniqlangan nutq oralig‘i sinov boshidan soniyalarda ko‘rsatiladi. Uchta gapdan so‘ng boshqa matnlar bilan sinash mumkin. Sinov matnlari tanish modeliga berilmaydi. Asl natija va avtomatik tuzatish alohida ko‘rinadi. Kuchli shovqin va bir vaqtning o‘zida bir necha kishi gapirishi tanish sifatini pasaytirishi mumkin.

Mikrofonni o‘chirsangiz, ovoz olish darhol to‘xtaydi. Boshlangan gap matnga aylanib, navbatdagi gaplar tartib bilan chatga tushadi. Suhbatdan chiqish tugallanmagan yozuvni va navbatni bekor qiladi. Xonadan chiqishda model xotiradan bo‘shatiladi. WebAssembly SIMD va Web Audio kerak.

Model yuklanmasa, ilova xato ko‘rsatadi. Yozuv tashqi xizmatga avtomatik yuborilmaydi. Avvalgi Scribe v2 rejimini alohida tanlash uchun `.env.local` ichida `VITE_STT_PROVIDER=elevenlabs` ni belgilang va dev serverni qayta boshlang yoki ilovani qayta yig‘ing. Shu rejimda audio ElevenLabs’ga yuboriladi. Model va litsenziya haqida [manbalar](ASSETS.md) bo‘limida o‘qing.

## Ikki kishilik va guruh suhbatlari

1. Bir nechta qurilma uchun [mahalliy HTTPS serverini](LAN.md) ishga tushiring. Faqat bitta kompyuterda tekshirish uchun ikkita brauzer oynasidan foydalanish mumkin.
2. Hisob egasi **Yangi xona** bo‘limida ismini va usulini tanlaydi. **Ikki kishi** yoki **Guruh** (jami 8 kishigacha) variantidan keyin **Xona yaratish** tugmasini bosadi.
3. **Taklif qilish** orqali havola, QR kod yoki 10 belgili kodni faqat suhbatdoshlarga bering. Mehmonlarga hisob paroli kerak emas. Har kim ovoz yoki ishorani mustaqil tanlaydi. Mikrofon va kamera foydalanuvchi yoqqandan keyin ishlaydi.
4. Ovozli rejimdagilar bir-birini mahalliy WebRTC orqali eshitadi. Ovozli xabar matnga aylanadi. Ishora rejimida bu matnni 3D tarjimon ko‘rsatadi. Qarshi tomonda qabul qilingan ishora va yozilgan xabar AI ovozida eshittiriladi. Aniqligi past ishorani yuborishdan avval tekshiring. Chatdagi tugma xabarni takrorlaydi.
5. Kamera tasviri qurilmada qoladi. TinyASR yozuvni qurilmada matnga aylantiradi. Sun’iy ovoz uchun o‘qiladigan matn ElevenLabs xizmatiga yuboriladi. Xona va xabarlar vaqtincha server xotirasida saqlanadi. Kod bilan kirgan odam oxirgi 50 ta xabarni ko‘radi va xona uchun ajratilgan ovoz xizmatidan foydalana oladi.
6. **Chiqish** qurilmalaringizni o‘chirib, joyingizni bo‘shatadi. Qisqa uzilishda joy 30 soniya saqlanadi. Qayta ulanganda mikrofon va kamerani qaytadan yoqing. Oxirgi odam chiqsa, server qayta ishga tushsa yoki xona egasining kirish muddati tugasa (ko‘pi bilan 4 soat), yangi xona kerak bo‘ladi.

### Kamerada ishorani tekshirish

Kamera ochilganda **Avtomatik ovoz** o‘chiq. Ishorani bajaring, qo‘lingizni tushiring va taklifni tekshiring. Bir nechta variant chiqsa, so‘zni tanlab **Gapga qo‘shish** yoki xonadagi **+** tugmasini bosing. Gapni tahrirlab, tayyor bo‘lganda yuboring. Yakunlangan bitta so‘zni ham alohida ayttirish mumkin. **Avtomatik ovoz** yoqilsa, kuchli tasdiqdan o‘tgan so‘zlar alohida aytiladi.

**Ishora qo‘shish** orqali nom kiriting. Har bir namuna uchun tugmani alohida bosing va bir xil qisqa harakatni ikki marta ko‘rsating. Kamera o‘chgunga qadar 20 tagacha nom va bilak hamda barmoq uchlarining yo‘llari shu brauzer xotirasida qoladi. Shaxsiy so‘z faqat siz tasdiqlasangiz yuboriladi. Ro‘yxatni **Barchasini o‘chirish** orqali tozalash mumkin.

[Sinov natijalari, ma’lumot yig‘ish va modelni yaxshilash rejasi](CAMERA-QUALITY.md)

### Ishora qayerda eshitiladi?

Bir qurilmada yoki xonada ovozli suhbatdosh bo‘lmasa, ishora o‘z qurilmangizda eshitiladi. Ovozli suhbatdosh bo‘lsa, ovoz uning qurilmasidan chiqadi. O‘zingiz ham eshitish uchun chatdagi ishorangiz yonida karnay tugmasini bosing.

Noaniq so‘z to‘g‘ri bo‘lsa, xonada **Ovozda yuborish**, bir qurilmada **So‘zni aytish** tugmasini bosing. Xato bo‘lsa, qayta ko‘rsatish tugmasini bosing. Brauzer ijroni to‘xtatsa, **Ovozni eshitish uchun bosing** tugmasi tayyor ovozni ishga tushiradi. Tez takrorlash uchun oxirgi 8 tagacha qisqa ovoz brauzer xotirasida saqlanadi va suhbatdan chiqishda o‘chiriladi.

## Bir qurilmada yuzma-yuz suhbat

- Hisobga kirib **Bir qurilmada suhbat**, keyin **Suhbatni boshlash** tugmasini bosing va kameraga ruxsat bering. Ovozli javoblar uchun **Mikrofonni yoqish** tugmasini bosing va mikrofonga ruxsat bering.
- Kamera yuz va ishora qilayotgan qo‘lni ko‘rishi kerak. Jonli rejimda har bir ishoradan keyin qo‘llarni yarim soniyacha tinch tuting yoki qisqa vaqt kadrdan tushiring. Avtomatik ovoz yoqilgandagina tizim takroriy tekshiruvdan o‘tgan so‘zni mustaqil aytadi. Boshqa takliflarni tasdiqlash, qayta ko‘rsatish yoki tahrirlanadigan gapga qo‘shish mumkin.
- Ovozli javobdagi tanaffus navbatni yakunlaydi. Matn va ishora ijrosi ekranga chiqadi. Lug‘atda bor iboralar va so‘zlar harakat bilan ko‘rsatiladi. Lug‘atda yo‘q so‘zlar asl yozuvda qoladi. Inkor yoki miqdorni noto‘g‘ri ifodalashi mumkin bo‘lgan tarjimalar matnda ko‘rsatiladi. Ijroni pauza qilish, ishoralar orasida yurish va xabarni qayta ko‘rish mumkin.
- **Videofayl** orqali yozuvni boshidan oxirigacha tekshirish, kadrdagi tarjimon burchagini tanlash va taklif qilingan so‘zning vaqtiga qaytish mumkin. Ovozga yuborish foydalanuvchi tasdig‘ini talab qiladi.
- Kamera, videofayl va ishora ijrosi qurilmada ishlaydi. TinyASR ovozni brauzerda matnga aylantiradi. Matnni ovozda o‘qish uchun internet kerak va matn ElevenLabs’ga yuboriladi. Suhbat xabarlari sahifa xotirasida turadi.

## Lug‘atdan namuna ko‘rish

Xonada kamera yoqilgach **Namuna** tugmasini bosing. Bir qurilmada **Ishora namunalari** bo‘limini oching. Lotin yoki kirill yozuvida qidiring. Natijadagi ishorani faqat siz ko‘rasiz. Suhbatdosh javob berganda uning gapi ustun turadi. [Lug‘at manbalari va sinov chegaralari](UZSL-SOURCES.md).

## Ishora ijrosi

Kamera va mikrofonni yoqmasdan ham **«Rahmat» ishorasini ko‘rish** tugmasi orqali 3D tarjimonni tekshirish mumkin. O‘ng tomonga «Assalomu alaykum. Iltimos, kitobni oching» deb yozib, **Ishorada ko‘rsatish** tugmasini bosing. Ovozli suhbatda bu ijro o‘z-o‘zidan boshlanadi.

Tarjimon beldan yuqori ko‘rinadi. Ishora rejimida o‘zingiz yozgan matnni yuborganingizdan keyin ham ijro boshlanadi. Jonli mikrofon gap uzunligi va shovqinga qarab 0,48–0,72 soniyalik sukutni gap tugashi deb oladi. Uzoq nutq yozuvlari 45 soniyagacha bo‘lgan qismlarda matnga aylantirilishi mumkin. Ilova qismlarni gap yakunida birlashtirib, keyin chatga va tarjimonga beradi. Taxminan uch daqiqadan ortiq uzluksiz nutq yoki yozuvdagi uzilish haqida ogohlantiradi.

Ijro tezligi qo‘l va barmoqlar harakatiga qarab moslashadi. Avval ko‘p so‘zli iboralar tanlanadi. Tinish belgilari va harakatlar orasidagi o‘tishlarga qarab pauza va tezlik o‘zgaradi. Lug‘at yozuvlaridagi ortiqcha kutish vaqti faqat ijro paytida qisqaradi. Kameradagi ishoralarni tekshirishda asl yozuv to‘liq ishlatiladi.

### Microsoft Rocketbox tarjimoni

Mahalliy server va tayyor yig‘ilma bir xil [Business Female 01](https://github.com/microsoft/Microsoft-Rocketbox/tree/0943055db6ec570bcef9f2c8b41c9e5467c808f9/Assets/Avatars/Professions/Business_Female_01) modelidan foydalanadi. Model ilovaning `public/vision/avatar/signer.glb` faylida saqlanadi. Alohida yuklash talab qilinmaydi. Modelni tarqatganda [MIT litsenziyasini](public/vision/avatar/LICENSE.txt) saqlang. [Manba va o‘zgartirishlar](public/vision/avatar/SOURCE.md) faylida asl materiallar hamda tayyor modelning SHA-256 qiymatlari berilgan.

Modelning 30 ta barmoq bo‘g‘imi va yuz ifodasi uchun 52 ta boshqaruvi bor. Yuz, qo‘l va kiyim sirti silliqlandi. Ilova teri rangini va ko‘zga tushadigan yorug‘likni sahnada sozlaydi. Qosh va qovoq harakatlari ishora yozuvidagi 14 ta nuqta asosida hisoblanadi. Yozuvlarda lab va qorachiq nuqtalari yo‘q. Tarjimon lab harakati yoki imo-ishora tilidagi barcha grammatik yuz ifodalarini tiklay olmaydi.

Ilova qo‘l, bosh va barmoqlarni yozilgan harakatlarga moslaydi. Har bir ishoraning asl davomiyligi saqlanadi. Keyingi harakat oldindan yuklanadi, ishoralar oralig‘ida bo‘g‘imlar silliq o‘tadi. WebGL 2 ishlamasa soddalashtirilgan chizma chiqadi. 38 ta qo‘shimcha harakat manbasi va ularni ommaviy tarqatishdan oldin tekshiriladigan jihatlar [manba izohida](public/vision/sign-motion/NOTICE-uzslr.txt) keltirilgan.

Kamera va ikkala model alohida fon jarayonlarida ishlaydi. 3D sahna ham brauzer imkon bersa alohida jarayonda chiziladi. Modullar birinchi marta yuklanayotganda ham suhbatni to‘xtatish mumkin. MediaPipe Holistic versiyasi aniq belgilangan. Uni yangilashda `scripts/vision-assets.mjs` dagi WebGL moslashuvini qayta tekshiring.

## Modellar va tekshiruv

MediaPipe Holistic yuz, qo‘l va tana nuqtalarini ajratadi. Brauzer ikkita ONNX modelini bajaradi. Ovoz Davronbek bilan Eleven v4 orqali, nutqni tanish TinyASR bilan ishlaydi. Natijalarni takrorlash ko‘rsatmalari va per-so‘z xulosalari [baholash hisobotida](SIGN-EVALUATION.md). Avvalgi integratsiya tarixi [UZSL-INTEGRATION.md](UZSL-INTEGRATION.md) faylida.

```sh
npm test
node scripts/check-sign-frames.mjs --full
npm run build
npm run preview
```

Loyiha React, Vite va Cloudflare Worker’dan foydalanadi. `python-vision/` eski ixtiyoriy modul. Mahalliy suhbat uchun uni ishga tushirish shart emas. Dizayn materiallarining manbalari [ASSETS.md](ASSETS.md) faylida.
