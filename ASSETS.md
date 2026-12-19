# Imkon AI media

## TinyASR va Silero VAD

- [TinyASR](https://github.com/dkaraush/tinyasr/tree/fcb04d3b46fde69a6f73461a75567f94d613f0f9) loyihasining WebAssembly modullari va `uz.tzf.gz` modeli GPL-3.0-or-later ostida. O‘zbekcha model kotib.ai bilan tayyorlangan. Ommaga tarqatishdan avval [litsenziya](https://github.com/dkaraush/tinyasr/blob/fcb04d3b46fde69a6f73461a75567f94d613f0f9/LICENSE) va tegishli manba kodini taqdim etish shartlarini tekshiring.
- [Silero VAD](https://github.com/snakers4/silero-vad) uchun [MIT litsenziyasi](public/licenses/silero-vad.txt) va [model manbalari](public/licenses/tinyasr.txt) ilova bilan beriladi. [Yuklovchi skript](scripts/prepare-tinyasr.mjs) siqilgan fayllarni ochadi va katta modelni ikkita qismga ajratadi. Model og‘irliklari o‘zgarmaydi.

## O‘zbek imo-ishora modeli va namunalar — 2026-12-15

- `public/vision/uzslr-50.onnx`: [akkomron/uzslr-isolated-dynamic](https://github.com/akkomron/uzslr-isolated-dynamic), commit `23c8bdcac9fedde497626656d3656e8ff7477208` dagi 50 ishorali PyTorch vaznlaridan eksport qilingan. Muallifning [Hugging Face Space metadata’si](https://huggingface.co/spaces/akkomron/uzslr/blob/main/README.md) MIT deb belgilangan. GitHub ildizida alohida LICENSE mavjud emas. Muallif: UzSLR / Komron; Imkon AI bu vaznlarni o‘zi o‘qitgan deb da’vo qilmaydi.
- `public/vision/uzsl-examples/*.gif`: shu pinned manbaning `show-50-signs/signs/*/rep_000.gif` namunalari. Source va hash ro‘yxati `manifest.json`da. Muallif tavsifiga ko‘ra namunalarni muallifning o‘zi bajargan; maktab ishtirokchilarining tasvirlari emas.
- `onnxruntime-web`: Microsoft, MIT. `@mediapipe/holistic`: Google, Apache-2.0. Runtime fayllari installed npm paketlaridan build paytida ko‘chiriladi; kamera tasviri tashqi xizmatga yuborilmaydi.

- `public/assets/muloqot-editorial.webp`: built-in image_gen orqali yaratilgan original illustrativ sahna. Haqiqiy mijoz, intervyu yoki DXM hamkorligini tasdiqlamaydi.
- Prompt: "Use case: photorealistic-natural. Asset type: premium inclusive communication website editorial photograph. Create a wide cinematic 16:9 editorial photograph, 2000px quality. An authentic contemporary Uzbek public service center with two young adult Central Asian people communicating across a light desk, a female service worker in a pale blue shirt attentively smiling at a male visitor in a dark teal casual overshirt, both relaxed, a thin laptop and small tablet on the desk, visitor gesturing naturally with open hands. No implication of an exact sign-language translation. Beautiful natural late afternoon daylight through large windows, emerald plants, understated navy and warm-white architecture. Camera at desk height, subtle film grain, shallow depth, world-class architecture/lifestyle photography, tactile realistic materials, lifelike faces and hands. Composition: people towards center-right, environment around them; intentional broad framing, no text, logos, watermark, cartoon or fake UI. This is an illustrative scene, not an actual customer testimonial."
- `zayniddin.webp`, `hojiakbar.webp`, `asadbek.webp`: foydalanuvchi bergan Imkon AI arxividagi AI bilan moslashtirilgan portretlardan olingan.
- `imkon-intro.mp4`: `scripts/render-intro.swift` bilan CoreGraphics/AVFoundation orqali yaratilgan 24 soniyalik 1080p motion video. Sintetik ovoz yoki AI avatar ishlatilmagan. Alohida `imkon-intro.vtt` captions mavjud. `scripts/inspect-video.swift` media xususiyatlarini va namunaviy kadrlarni tekshiradi.
- Ikonlar: Lucide React. Logotipda muloqot/to‘lqin motivi. Three.js 3D halqalar real vaqtda render qilinadi.
- Shriftlar: Google Fonts orqali DM Sans va Manrope; tizim sans-serif fallback mavjud.

## Oq-ko‘k, qahramonli yangilanish

- `public/assets/imkon-friends.webp`: built-in image_gen, haqiqiy alpha-kanalli yangi qahramonlar kompozitsiyasi. Referens: foydalanuvchining ZuildLab loyihasidagi `public/feedback/mascot-v4-1024.webp`. Prompt: shu jingalak sochli do‘stona bolaning yuzi va premium 3D uslubini saqlab, ko‘k kiyimli bola salomlashadi; oq-ko‘k kiyimli qiz planshet ushlaydi; kichik ko‘k muloqot roboti, ko‘k-sariq suhbat bulutlari, oq bulut taglik; to‘liq gavdalar, yumshoq yorug‘lik, toza anatomiya, shaffof fon, matnsiz va begona franchise qahramonlarisiz.
- `public/assets/guide-boy.webp`: aynan foydalanuvchining ZuildLab loyihasidagi yuqori sifatli yordamchi qahramon. Sahifa, chat, kirish oynasi va videoda ishlatilgan.
- Dizayn: foydalanuvchining yangi talabi bo‘yicha oq, osmonrang, ko‘k; kichik sariq va binafsha aksentlar; Nunito yumaloq shrifti, qahramonlar va to‘liq yangi `src/playful.css`.

## Tasdiqlangan Imkon AI logotipi

Foydalanuvchi yuborgan yashil–ko‘k–binafsha doirali, ikki inson, ovoz to‘lqini, qo‘l va sxema aks etgan logo built-in image_gen bilan shakli va ranglari saqlangan holda shaffof fonga moslashtirildi. Yakuniy manba: public/brand/imkon-logo-master.png; PNG/WebP, favicon, app ikonlari va OG preview shu manbadan tayyorlangan. Prompt: “Precise cleanup of this existing logo only. Keep its exact circular gradient ring, two people, five audio bars, supporting white hand and circuit-dot shapes, all positions and proportions. Remove every stray colored pixel and irregular alpha patch; smooth anti-aliased boundaries, transparent background, opaque white hand; no redesign or text.” Logotip navigatsiya, login, akkaunt, footer, brauzer ikonlari, preview va tanishtiruv videosiga qo‘shilgan.
