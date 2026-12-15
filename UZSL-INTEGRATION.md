# Imkon AI — avvalgi UzSLR integratsiyasi

Bu avvalgi 50 ishorali versiyaning tarixiy qaydi. Amaldagi mahalliy ikki tomonlama suhbat, ikkala yangi sinov yo‘nalishi va aniqlik natijalari [SIGN-EVALUATION.md](SIGN-EVALUATION.md) faylida.

Tekshiruv: 2026-12-15. Ishchi nusxa: `imkon-ai-hackathon`. Sayt: https://imkon.zuildlab.uz.

## Mavjud server va ma’lumotlar

| Qism | Aniqlangan holat |
| --- | --- |
| Cloudflare | `imkon-ai-hackathon` Worker, static assets va domen. Mavjud OAuth orqali boshqaruv kirishi tekshirildi. |
| Akkaunt | Server secrets: `ACCOUNT_USERNAME`, `ACCOUNT_PASSWORD_SHA256`, `SESSION_SECRET`. 4 soatlik imzolangan HttpOnly cookie. Parolning ochiq qiymati deployga qo‘shilmagan. |
| ElevenLabs | `ELEVENLABS_API_KEY` foydalanuvchi bergan yangi hisob kaliti bilan almashtirildi. Davronbek ovozi va `eleven_v4` o‘zbek tili mavjudligi API orqali tasdiqlandi. Kalit faqat serverda. |
| Xabarlar | React sahifa xotirasida; yangilanganda yo‘qoladi. Qulaylik sozlamalari localStorage’da. |
| Supabase | `supabase/schema.sql` ichida preferences, rooms, room_members, messages va RLS sxemasi bor. Faol frontend shu bazaga ulanmaydi; Worker’da Supabase binding topilmadi. Bu sxema amalda deploy qilingan bazani tasdiqlamaydi. |
| Python | `python-vision` eski 7 holatli ixtiyoriy xizmat. Alohida serverga joylanmagan va asosiy kameraga ulanmagan. |
| Sites | Mahalliy `.openai/hosting.json`dagi tarixiy loyiha joriy connector hisobida topilmadi. Amaldagi hosting Cloudflare orqali boshqarildi. |
| Pilot | `https://imkon.terantrade.uz` alohida xizmat, bosh sahifa HTTP 200. Uning ichki bazasi yoki hisobiga kirish tasdiqlanmagan. |

Ishora tanish uchun yangi SQL bazasi kerak emas: hozir model va reference namunalari statik fayllar sifatida saqlanadi. Foydalanuvchi kamerasi yoki biometrik nuqtalari yig‘ilmaydi.

## Tekshirilgan til manbalari

| Manba | Foydalanish |
| --- | --- |
| [UzSLR](https://github.com/akkomron/uzslr-isolated-dynamic) | O‘zbekcha 50 dinamik ishora modeli va namunalari. Asosiy integratsiya shu manbaga tayandi. |
| [Muallif Hugging Face Space’i](https://huggingface.co/spaces/akkomron/uzslr/blob/main/README.md) | Metadata’da MIT ko‘rsatilgan. Model va namuna manbasi UI va provenance fayllarida saqlangan. GitHub ildizida alohida LICENSE fayli topilmadi; huquqiy holat bo‘yicha qo‘shimcha xulosa qilinmagan. |
| [akkomron/uzsl_kunuz](https://huggingface.co/datasets/akkomron/uzsl_kunuz) | Dataset qo‘lda tasdiqlanadigan kirish bilan cheklangan. Yuklab olinmadi, kirish so‘rovi yuborilmadi. |
| [O‘zbek imo-ishora lug‘ati](https://imo-ishora.uz/) | 2000+ so‘zli ta’lim manbasi. UI’da tashqi havola berildi; materiallar ommaviy ko‘chirilmadi va modelni o‘qitishga ishlatilmadi. |
| [Qudratulloh/Surdo_Uzsl](https://huggingface.co/Qudratulloh/Surdo_Uzsl) | Apache-2.0 metadata bor, lekin tekshiruvda model vaznlari mavjud emas; integratsiya qilinmadi. |
| [UAlpha40](https://data.mendeley.com/datasets/3pvnnckxyb/3) | Pokiston/Urdu alifbosi uchun. O‘zbek tilining o‘rniga ishlatilmadi. |

Bu internetdagi barcha datasetlarning to‘liq ro‘yxati emas; vazifaga mos topilgan va tekshirilgan manbalar ro‘yxati.

## Integratsiya

1. `@mediapipe/holistic` yuz va ikki qo‘lni brauzerda kuzatadi.
2. 32 ketma-ket kadrdan 118 nuqta tanlanadi. Treningdagi normalizatsiya, bir kadr va ikki kadr farqlari saqlanadi: `32 × 708`.
3. `onnxruntime-web` CNN/Transformer modelini WASM’da bajaradi. Asosiy kamera eski canned Gesture Recognizer klasslarini tarjima qilmaydi.
4. Softmax ishonchi 0.85 va eng yaqin klassdan farq 0.25 dan past bo‘lsa natija chiqarilmaydi. Modelda maxsus unknown klassi yo‘q, shu sabab yuqori ishonch ham haqiqiy ishora ekanini kafolatlamaydi.
5. Har yangi ishoradan oldin qo‘llarni kamida 600 ms kadrdan olish kerak. Oradagi uzun kadr uzilishi ketma-ketlikni tozalaydi. Natija foydalanuvchi tasdiqlaguncha ovozga uzatilmaydi.
6. Muallifning 50 reference GIF’i select orqali ko‘rsatiladi. Ular yangi trening dataseti yoki mustaqil test to‘plami deb hisoblanmaydi.

Model commit: `23c8bdcac9fedde497626656d3656e8ff7477208`.
Vaznlar SHA-256 va ONNX SHA-256: `public/vision/uzslr-source.json`.
GIF manbalari va fayl xeshlari: `public/vision/uzsl-examples/manifest.json`.
Asl modelning e’lon qilingan test aniqligi Imkon AI kamerasida o‘lchangan natija sifatida ko‘rsatilmagan.

## Tekshiruv

- Asl PyTorch preprocessing va modeliga qarshi uchta deterministik parity fixture: preprocessing farqi eng ko‘pi `4.77e-7`; ONNX logit farqi eng ko‘pi `1.55e-6`.
- UI login/chiqish, kamera ruxsati rad etilishi va ovoz so‘rovlari; server sessiya va API himoyasi regressiya testlari.
- Yangi kamera simulyatsiyasi: 32 kadr yig‘ish, natijani tasdiqlash, tasdiqsiz ovoz yubormaslik, dublikatni to‘xtatish, kamera/modelni yopish.
- Noto‘g‘ri ketma-ketlik, noaniq/NaN natija, qo‘llarni tushirish va kadr oralig‘i bo‘yicha unit testlar.
- Jonli yangi ElevenLabs hisobi: TTS HTTP 200; 49,780 bayt audio; STT HTTP 200 va shu o‘zbekcha gap qaytdi. Bu haqiqiy mikrofondagi shovqinli nutq aniqligi testi emas.
- Brauzer boshqaruv host’i mavjud emas. Haqiqiy brauzerdagi Holistic/WASM yuklanishi va real odamning imo-ishorasini tanish sifati ushbu sessiyada vizual tekshirilmagan.

`npm test` va `npm run build` odatiy tekshiruvlar. Modelni qayta eksport qilish uchun `.uzslr-build/`ga pinned manba fayllari va `best_model.pth`ni olib, `scripts/export-uzslr.py` ishlatiladi. Bu vaqtinchalik katalog Git’da kuzatilmaydi; model provenance’i va ishlab chiqarish ONNX fayli saqlanadi.

Joylangan Worker versiyasi: `a3e0b41d-14b7-49ca-9261-99284f6537d3`. Joylashdan keyin bosh sahifa, yangi frontend JS, model, Holistic fayllari, ONNX WASM va GIF namunalar HTTP 200 qaytardi; jonli modelning SHA-256’i mahalliy modelga mos. Login/session HTTP 200 va ElevenLabs sozlanganligi tasdiqlandi. Parity tekshiruvini takrorlash: `node scripts/verify-uzslr-parity.mjs`.

GitHub freeze saqlandi: Imkon AI loyihasining remote reposi o‘qilmadi, fetch/push qilinmadi. Uchinchi tomon UzSLR manbasi alohida repozitoriy. Sayt Cloudflare orqali yangilanadi.
