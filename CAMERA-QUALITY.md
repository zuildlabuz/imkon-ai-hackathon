# Imkon AI kamerasi bo‘yicha texnik xulosa

**Qaror.** Hozir foydalanuvchi so‘zni tanlab, matnini tuzatib, keyin suhbatdoshiga yuboradigan rejimni ishlatish ma’qul. Tezkor ovozni faqat foydalanuvchi o‘zi yoqadi. Erkin o‘zbek imo-ishora nutqini mustaqil tarjima qilish uchun dalillar yetarli emas.

## Nima tekshirildi

Ikki darsdagi 34 ta oldindan belgilangan oraliq bir xil kadrlar va o‘zgarmagan ONNX vaznlari bilan ikki marta tahlil qilindi. Mezoni bir xil yorliq, katta-kichik harf va tutuq belgisi tenglashtirildi. Sinonimlarga ball berilmadi. Bu to‘plam qaror qoidalarini ishlab chiqishda ishlatildi. Umumlashtirishni o‘lchash uchun boshqa ishtirokchilar bilan yangi sinov kerak.

| Guruh | Talqin | To‘g‘ri | Noto‘g‘ri | Taklifsiz |
| --- | --- | ---: | ---: | ---: |
| Barcha 34 bo‘lak | Avval | 1 | 5 | 28 |
| Barcha 34 bo‘lak | Yangi | 3 | 5 | 26 |
| Lug‘atda aynan bor 11 nom | Avval | 1 | 1 | 9 |
| Lug‘atda aynan bor 11 nom | Yangi | 3 | 0 | 8 |
| Aynan mos nomi yo‘q 23 holat | Avval | 0 | 4 | 19 |
| Aynan mos nomi yo‘q 23 holat | Yangi | 0 | 5 | 18 |

- “Qor” saqlandi, “yomg‘ir” va “ko‘prik” qo‘shildi. “Yashil” uchun “javob” chiqishi to‘xtadi. “Tabiat” uchun yangi xato taklif paydo bo‘ldi. “Bulut” uchun “quyon” muammosi qoldi.
- Yangi rejimdagi 8 taklifdan 3 tasi to‘g‘ri. Top-1 va uchta variant ichida topish bo‘yicha natija bir xil, 3/34. Boshqa variantlar bu testda qo‘shimcha to‘g‘ri javob bermadi.
- 34 tadan hech biri ikkala usulda ham avtomatik ovoz mezonidan o‘tmadi. Jim qolish xatosiz tarjimani kafolatlamaydi. Alohida parchalardan gap bo‘yicha WER hisoblanmadi.
- Bir mahalliy WASM o‘lchovida 95-persentil 136 ms dan 241 ms gacha ko‘tarildi. Bu faqat model va qaror vaqti. Kamera, MediaPipe, tarmoq va ovoz vaqti kirmaydi. Ko‘proq tekshiruv narxini qurilmalarda alohida kuzatish kerak.
- Oldindan tanlangan “Bozor” harakati Chrome ichidagi modelda to‘g‘ri topildi. Yozuvni kamera oqimida takror-takror qo‘yganda ajratish beqaror bo‘ldi. Ishora tugagach qo‘llar kadrdan tushishi taqlid qilingan takroriy sinovda “Bozor” taklif qilindi. Bu jismoniy kamera bilan mustaqil foydalanuvchi sinovi emas.

[Har bir bo‘lak bo‘yicha natijalar](evaluation/camera-review-v1.json) · [Asl videolar, vaqt chegaralari va model versiyalari](evaluation/uzsl.json)

## Ishlaydigan yechim

1. **Kamera.** Bir xil parametrlar [sign-policy.js](src/sign-policy.js) da turadi. Vaqt belgilarini hisobga olish, haqiqiy kuzatuvlar sonini tekshirish va kadrning tomonlar nisbatini moslash saqlandi. GPU birinchi kadrni qaytarmasa, eskirgan ish to‘xtatiladi. Yangi CPU kuzatuvchisi yengil rejimda keyingi kadrni oladi.
2. **Ishora chegarasi.** Dastlabki oraliq 2,4 soniya. Tanaffus topilmasa, 1,2 soniya qadam bilan tekshirish davom etadi. Uzun ishoraning boshi saqlanadi. Uzun bo‘lak javobsiz qolsa, oxirgi 2,4 soniyadagi mustaqil tasdiqlangan variant faqat ko‘rib chiqishga beriladi.
3. **Tanlash.** Oddiy model chegarasi 0,85. Qo‘shimcha taklif uchun 0,80 ball va 0,25 farq uch kesimda bir xil yetakchi so‘z bilan tekshiriladi. Ikki kuchli variantning har biri kamida 0,25, yig‘indisi 0,90 bo‘lsa, uch kesimda ayni tartibda takrorlanishi kerak. Yetarli asos bo‘lsa uchtagacha so‘z ko‘rsatiladi. Bular ishchi mezonlar, kalibrlangan ehtimollar emas.
4. **Ovoz.** Taklifni tanlash xabar yubormaydi. Yuborish alohida amal. Ixtiyoriy avtomatik rejimda avvalgi 0,95, takroriy model tekshiruvi va mustaqil tasdiq talablari saqlandi. DTW boshqa so‘zni ko‘rsatsa, foydalanuvchi tanlaydi. Tezkor rejimda ham qoralama ustiga yangi so‘z aytilmaydi. Oxirgi sakkizta qisqa audio uchun mavjud xotira keshi ishlatiladi.
5. **Shaxsiy lug‘at.** Ikki namuna yelkaga nisbatan o‘lchanadi. Har qo‘lda bilak va beshta barmoq uchining yo‘li 24 nuqtada taqqoslanadi. Har ikkala namuna bir xil nomni ko‘rsatishi kerak. Moslik avtomatik ovozga yetarli emas. Nom va qisqartirilgan harakat faqat vaqtinchalik xotirada qoladi. Kamera o‘chirilganda tozalanadi. Umumiy model qayta o‘qitilmaydi.

## Professional foydalanishga chiqish rejasi

| Bosqich | Amal | Natijani qanday baholash kerak |
| --- | --- | --- |
| 1. Lug‘at | O‘zbek imo-ishora tili foydalanuvchilari va tarjimonlar bilan 23 ta nomni tekshirish. Sinonim, birikma, hududiy variant va haqiqiy yangi ishorani ajratish. | Har bir tushuncha uchun identifikator, mumkin bo‘lgan yozilishlar va ijro namunalari. |
| 2. Ma’lumot | Dastlab takror ishlatiladigan 30 ta ishora, 20 ishtirokchi, 2 alohida kun, har birida 3 ijro. Jami 3 600 yozuv rejalashtiriladi. Qo‘shimcha ravishda oddiy qo‘l harakatlari, noma’lum ishora va tabiiy gaplar olinadi. | Rozilik, o‘chirish tartibi, psevdonim, qurilma, vaqt, yoritish, chap/o‘ng qo‘l va ikki mutaxassis belgilagan yorliqlar. |
| 3. Mustaqil baholash | Masalan, 12 ishtirokchi o‘qitish, 4 kishi tekshirish va kalibrlash, 4 kishi yopiq sinov uchun. Bir ishtirokchining yoki bir videoning nusxalari boshqa guruhga o‘tmasin. Noma’lum tushunchalar ham ajratilsin. | So‘z darajasida Top-1, Top-3, taklifsiz ulush, xato avtomatik ovoz, o‘tkazib yuborish va har bir guruhdagi natija. |
| 4. O‘qitish | Avval hozirgi BiGRU va kichik TCN/GRU modelini bir xil ajratmada solishtirish. Faqat o‘quv qismida masshtab, tezlik, burchak va yo‘qolgan kadrlarni o‘zgartirish. Ko‘zgu aksini faqat til mutaxassisi tasdiqlagan ishoralarga qo‘llash. | Har bir oynadagi koordinatalar, ko‘rinish niqobi, vaqt va tezlik. ONNX eksportidan keyin ayni yozuvlarda PyTorch va brauzer natijalari taqqoslanadi. |
| 5. Uzluksiz gap | Tabiiy gaplar uchun ishora ketma-ketligi va tarjimon tekshirgan matnni juftlash. CTC yoki o‘rgatilgan chegara detektorini sinash. | Uzluksiz ketma-ketlikda WER, tushib qolgan va qo‘shilgan so‘zlar, inkor, ism va sonlar bo‘yicha xatolar. |
| 6. Qurilmalar | Past va o‘rta quvvatli Android, iPhone hamda kompyuterda sinash. Ikki domen uchun bir xil yig‘ilma, model fayllari va qoidalar versiyasini tekshirish. | Kamera FPS, ishora oxiridan matngacha va birinchi ovozgacha p50/p95, uzilishdan tiklanish, avvalgi yig‘ilmaga qaytish. |

**Pilot uchun taklif etiladigan maqsadlar.** Mustaqil ishtirokchilarda tanlangan lug‘at bo‘yicha Top-1 kamida 85%, Top-3 kamida 95%, matngacha p95 800 ms dan kam bo‘lsin. Avtomatik ovoz uchun xato ulushi, avtomatik qamrov va noma’lum harakatdan yanglish ovoz chiqishini birga hisobot qiling. Masalan, kamida 300 mustaqil avtomatik chiqishda xato kuzatilmasligi va ma’lum ishoralarning kamida yarmiga avtomatik javob berilishi boshlang‘ich maqsad bo‘lishi mumkin. Bular erishilgan natijalar yoki sanoat standarti emas. Qabul mezonlari jamoa va foydalanuvchilar bilan kelishiladi.

**Model tanlash.** UzSLR va BiGRU turli xususiyatlar bilan o‘qitilgan. Ularning kirish formatini vaznlarni qayta o‘qitmasdan bir xil qilish natijani buzishi mumkin. Har bir model alohida kalibrlanadi. Noma’lum harakatlarni aniqlash uchun alohida salbiy misollar kerak. LLM orqali matnni tuzatish ishlatilsa, dastlabki so‘zlar ko‘rinadi va foydalanuvchi ma’noni tasdiqlaydi. Kamera yoki yuz tasvirini tashqi serverga uzatish joriy yechimga kiritilmagan.

## Sinovni takrorlash

Mavjud model fayllari, Node.js, OpenCV va MediaPipe Holistic kerak. Har safar bo‘sh vaqtinchalik katalog ishlating. JSONL fayllari tana va yuz koordinatalarini saqlaydi. Ularni Git’ga qo‘shmang.

```sh
npm run test:camera
work=$(mktemp -d)
python3 scripts/extract-sign-frames.py qa/uzsl-evaluation/ranglar.mp4 "$work/lesson-48.jsonl"
python3 scripts/extract-sign-frames.py qa/uzsl-evaluation/tabiat.mp4 "$work/lesson-56.jsonl"
node scripts/evaluate-camera-review.mjs "$work" > "$work/natija.json"
```

Yangi yozuvlar uchun ikkinchi argumentda alohida JSON fayl bering. Undagi har bir id nomiga mos JSONL kerak. Dastur asl model vaznlarini tekshiradi. Har bir bo‘lak uchun kutilgan nom, taklif, ovozga ruxsat va vaqtni qaytaradi.

```json
{"recordings":[{"id":"test-01","intervals":[{"startSec":1,"endSec":3,"expected":"kitob"}]}]}
```

## Tavsiya qilingan usullar bo‘yicha manbalar

- [UzSLR-50](https://github.com/akkomron/uzslr-isolated-dynamic) o‘zbekcha alohida ishoralarni kuzatish va o‘qitish uchun asos. [WLASL-100](https://github.com/unpaid-npc/Sign-Language-Recognition) loyihasidagi bir nechta variant ko‘rsatish usulini alohida so‘zlarda sinash mumkin.
- [ASL-to-Voice](https://github.com/iamEtornam/ASL-to-Voice) ketma-ketlikdan matn olish bosqichlarini ko‘rsatadi. [SLR](https://github.com/0aqz0/SLR) bir necha model oilasini, [CSLR-IIGA](https://github.com/HoseinRanjbar/CSLR-IIGA) esa uzluksiz ishoralar orasidagi bog‘lanishni o‘rganadi. Bu tizimlarning boshqa tillardagi natijalarini o‘zbekchaga ko‘chirib bo‘lmaydi.
- [Guo va hammualliflar](https://proceedings.mlr.press/v70/guo17a.html) tasniflash ballarini kalibrlashni, [Liu va hammualliflar](https://arxiv.org/abs/2010.03759) noma’lum kirishlarni ajratish usulini tavsiflaydi. Ikkisini ham yangi mahalliy ma’lumotda tekshirish kerak.
