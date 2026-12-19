# Bir Wi-Fi tarmog‘ida Imkon AI suhbati

`npm run lan` tayyor ilovani HTTPS orqali ulashadi. Uni faqat o‘zingiz ishonadigan mahalliy tarmoqda ishga tushiring. `npm run dev` va `npm run preview` avvalgidek shu kompyuter uchun ishlaydi.

## Telefon va kompyuterni ulash

1. Ikkala qurilmani bir Wi-Fi tarmog‘iga ulang. Kompyuterda [README](README.md) bo‘yicha bog‘liqliklar va server hisobini sozlang. Hisob ochish ma’lumotlarini yoki API kalitlarini telefonga yubormang.
2. Kompyuterning Wi-Fi yoki Ethernet sozlamalarida joriy IPv4 manzilini toping. Quyidagi misoldagi `192.168.1.25` ni o‘sha manzilga almashtiring.
3. Kamera va mikrofon uchun ikkala qurilma ishonadigan HTTPS sertifikatidan foydalaning. PEM sertifikat zanjiri va uning yopiq kaliti kompyuterda, loyihadan tashqarida saqlansin. Sertifikatning `subjectAltName` maydonida kompyuterning haqiqiy IP manzili `IP Address` sifatida ko‘rsatilishi kerak.

```sh
LAN_HOST=192.168.1.25 \
LAN_CERT_FILE="$HOME/imkon-tls/server.crt" \
LAN_KEY_FILE="$HOME/imkon-tls/server.key" \
npm run lan
```

4. Terminal ko‘rsatgan HTTPS manzilini kompyuterda oching. Hisobga kirib xona yarating. Telefonda taklif havolasi yoki QR kod orqali xonaga kiring. Manzil `https://192.168.1.25:4179/` ko‘rinishida bo‘ladi. Telefon uchun `127.0.0.1` manzili telefonning o‘zini bildiradi.
5. Brauzer tegishli ruxsatlarni so‘raganda kamera yoki mikrofonni yoqing. Suhbat tugagach serverni `Ctrl+C` bilan to‘xtating. Xona holati shu jarayon xotirasida saqlanadi va qayta ishga tushirilganda o‘chadi.

### Sertifikat hali yo‘q bo‘lsa

`LAN_HOST=192.168.1.25 npm run lan` tizimdagi `openssl` yordamida ikki kun amal qiladigan vaqtinchalik, o‘zi imzolagan sertifikat yaratadi. Har bir ishga tushirishda sertifikat yangilanadi. Terminal uning SHA-256 izini va ochiq `.crt` fayli yo‘lini ko‘rsatadi. Server tizimning ishonchli sertifikatlar ro‘yxatini o‘zgartirmaydi.

**Telefon bu sertifikatga avtomatik ishonmaydi.** Brauzer ogohlantirishi, kamera yoki mikrofon ishlamasligi mumkin. Sertifikat ogohlantirishini chetlab o‘tmang. Haqiqiy qurilmalarda sinash uchun qurilmalarda ishonchli bo‘lgan mahalliy sertifikat markazi imzolagan server sertifikatini yuqoridagi buyruqda ko‘rsating. Zarur bo‘lsa, tarmoq administratori qurilmaga markazning tasdiqlangan ochiq ildiz sertifikatini o‘rnatsin. Server yoki sertifikat markazining yopiq kaliti hech qachon tarqatilmaydi.

## Qo‘shimcha sozlamalar

- `LAN_HOST` berilmasa, server Wi-Fi yoki Ethernet qurilmalaridan bitta aniq xususiy IPv4 manzilini tanlaydi. Bir nechta manzil bo‘lsa, uni qo‘lda belgilang. Server `0.0.0.0` yoki ommaviy IP manzilida ishlamaydi.
- `LAN_PORT` odatda `4179`. Port band bo‘lsa boshqa bo‘sh portni tanlang. Sertifikat `127.0.0.1` ni ham qamrasa, kompyuterda shu port orqali `https://127.0.0.1:4179/` ham ochiladi.
- `LAN_LOOPBACK_PORT=4178` qo‘shilsa, kompyuterning o‘zida alohida `http://127.0.0.1:4178/` tinglovchisi ishlaydi. Avval ushbu portni band qilgan mahalliy serverni to‘xtating. Telefon baribir HTTPS havolasidan foydalanadi. Brauzer HTTP manzilida xavfsiz cookie’ni qabul qilmasa, kompyuterda ham HTTPS manzilini oching.
- `LAN_HOST=127.0.0.1 npm run lan` faqat shu kompyuterda HTTPS sinovini boshlaydi. `node --test scripts/lan-server.test.mjs` vaqtinchalik sinov hisobidan foydalanib, faqat shu kompyuterda ikki ulanish orasidagi xabarlarni tekshiradi.

## Ulanishdagi muammolar

- Telefon saytni ochmasa, kompyuterdagi IP manzil o‘zgarmaganini va qurilmalar bir-biriga ulana olishini tekshiring. Mehmonlar Wi-Fi tarmog‘i qurilmalarni bir-biridan ajratishi mumkin. Tizim xavfsizlik devorida faqat kerakli mahalliy tarmoq va portga ruxsat bering. Router orqali internetga port ochmang.
- Sahifa ochilib, kamera yoki mikrofon ishlamasa, avval HTTPS sertifikati ishonchli ekanini va brauzer ruxsatlarini tekshiring.
- Xonalar mahalliy serverda ishlaydi. TinyASR modeli lokal serverdan yuklanadi. Har bir qurilma o‘z nutqini o‘zi matnga aylantiradi. Ovozli rejimdagilar WebRTC orqali bir-birini eshitadi. Matnni ovozga aylantirish uchun serverga internet va ElevenLabs kaliti kerak. Matn ElevenLabs xizmatiga yuboriladi. Faqat Scribe rejimi tanlangan yig‘ilmada mikrofon yozuvi ham shu xizmatga yuboriladi.
