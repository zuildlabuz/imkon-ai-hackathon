# Imkon AI — Zuild Team

Inklyuziv muloqot: matn, ovoz va kameradagi asosiy qo‘l holatlari.

**Sayt:** https://imkon.zuildlab.uz

Sinov akkauntining kirish ma’lumotlari alohida taqdim etiladi.

## Ishlaydigan funksiyalar

- Login/parol serverda tekshiriladi; sessiya HttpOnly/Secure cookie orqali boshqariladi.
- O‘zbekcha TTS: Davronbek — Journalist, Eleven v4.
- O‘zbekcha STT: ElevenLabs Scribe v2, yozuvni tekshirish va tasdiqlash.
- Kamera ruxsati, MediaPipe’da 7 asosiy qo‘l holati va qo‘lni tebratib salomlashish, o‘zbekcha nom va ovoz.
- Responsive oq-ko‘k dizayn, original 3D qahramonlar, karusel, 1080p subtitrli video.

To‘liq o‘zbek imo-ishora tili tarjimasi mavjud emas. Masofaviy videoaloqa alohida pilotga havola orqali ochiladi. Xabarlar sahifa xotirasida qoladi.

## Qurish

```sh
npm install
npm test
npm run build
```

React/Vite, Cloudflare Worker va static assets. Worker konfiguratsiyasi: `wrangler.cloudflare.json`. API kaliti, parol xeshi va sessiya siri repozitoriyga kiritilmagan; ular server secrets’da saqlanadi. `.env.example` sozlama nomlarini ko‘rsatadi.

## AI va materiallar

ChatGPT matn/kod/dizayn ishlarida; OpenAI imagegen maxsus illustratsiya va qahramonlarni tayyorlashda ishlatilgan. Lucide ikonlari, Google MediaPipe va Google Fonts ishlatiladi. Tafsilotlar: ASSETS.md. Kamera modeli: Google MediaPipe Gesture Recognizer.

## Tekshiruv

Server login/sessiya, avtorizatsiya va ovoz endpointlari, UI login/chiqish, kamera ruxsati rad etilishi, matn kiritish va harakatni barqaror aniqlash testlari mavjud. Haqiqiy ElevenLabs TTS va STT sinovlari muvaffaqiyatli bajarilgan. Haqiqiy qurilmadagi kamera aniqligi hali foydalanuvchi sinovini talab qiladi.

## Python

`python-vision/` ichida ixtiyoriy FastAPI + MediaPipe + OpenCV serveri bor. U alohida deploy qilinmagan; saytdagi kamera brauzer modelidan foydalanadi.

## Kamera yangilanishi

Ikki qo‘lni kuzatish, qo‘l nuqtalari geometriyasi orqali zaxira aniqlash, GPU/CPU va Hand Landmarker zaxira yuklanishi, salomlashishda bir necha yo‘nalish almashishini tekshirish qo‘shilgan. Mayda titrash, bir martalik surish va vertikal harakat salomlashish deb qabul qilinmaydi. Kamera yuklanish/xato holatlari, qayta yuklash va yo‘riqnoma ko‘rsatiladi. Bu avtomatlashtirilgan va simulyatsiya testlari bilan tekshirilgan; haqiqiy qurilmada kamera sinovi hali kerak.
