# Ixtiyoriy Python kamera xizmati

Asosiy sayt MediaPipe’ni brauzerda ishlatadi. Bu modul xuddi shu yettita qo‘l holatini Python/FastAPI, MediaPipe va OpenCV bilan serverda tanish uchun tayyorlangan. To‘liq imo-ishora tili yoki harakat ketma-ketliklari tarjimasi emas.

Python 3.11 yoki 3.12 virtual muhitda `pip install -r requirements.txt` bilan kutubxonalarni o‘rnating. `VISION_ACCESS_TOKEN` uchun tasodifiy kamida 32 belgili sir yarating va muhitda belgilang. Tokenni brauzer kodiga yozmang. `GESTURE_MODEL_PATH` ixtiyoriy; sukutda saytdagi rasmiy `.task` modeliga qaraydi.

Loyiha ildizidan `uvicorn python-vision.app:app --host 127.0.0.1 --port 8000` o‘rniga shu papkaga o‘tib `uvicorn app:app --host 127.0.0.1 --port 8000` bilan ishga tushiring.

- `GET /health`: model holati.
- `POST /recognize`: `image` multipart maydoniga JPEG/PNG, `X-Vision-Token` headeriga server siri. Natija: `category`, `text_uz`, `confidence`.
- Maxfiy tokenni faqat backenddan yuboring; internetga ochishda HTTPS va tarmoq cheklovlari kerak.
- Hosted Sites serveri Cloudflare Worker bo‘lgani uchun Python jarayonini ishga tushirmaydi. Bu Python modul alohida serverga hali joylanmagan va sayt unga ulanmagan. Saytdagi kamera funksiyasi brauzer modeli orqali ishlaydi.
- Shu muhitda Python moduli sintaksisi tekshirilgan; native kutubxonalar bilan inferensiya sinovi o‘tkazilmagan.
