"""Optional Python inference service; the hosted Site uses on-device inference by default.
Run behind HTTPS and a private network/proxy. Set VISION_ACCESS_TOKEN before launch.
"""
import os
from pathlib import Path
from threading import Lock
import secrets
import cv2
import numpy as np
import mediapipe as mp
from fastapi import FastAPI, File, Header, HTTPException, UploadFile
from mediapipe.tasks import python
from mediapipe.tasks.python import vision

TOKEN = os.environ.get('VISION_ACCESS_TOKEN', '')
if len(TOKEN) < 32:
    raise RuntimeError('Set VISION_ACCESS_TOKEN to a random secret of at least 32 characters.')
MODEL = Path(os.environ.get('GESTURE_MODEL_PATH', str(Path(__file__).parents[1] / 'public/vision/gesture_recognizer.task')))
LABELS = {
    'Open_Palm': 'Ochiq kaft.', 'Closed_Fist': 'Musht.',
    'Thumb_Up': 'Bosh barmoq yuqoriga ko‘tarilgan.',
    'Thumb_Down': 'Bosh barmoq pastga qaratilgan.',
    'Pointing_Up': 'Ko‘rsatkich barmoq yuqoriga ko‘tarilgan.',
    'Victory': 'Ikki barmoq ko‘tarilgan.',
    'ILoveYou': 'Bosh, ko‘rsatkich va jimjiloq barmoqlar ko‘tarilgan.',
}
recognizer = vision.GestureRecognizer.create_from_options(vision.GestureRecognizerOptions(
    base_options=python.BaseOptions(model_asset_path=str(MODEL)),
    running_mode=vision.RunningMode.IMAGE, num_hands=1,
    min_hand_detection_confidence=.6,
))
lock = Lock()
app = FastAPI(title='Imkon AI — Python hand vision', docs_url=None, redoc_url=None)

@app.get('/health')
def health():
    return {'status': 'ok', 'engine': 'MediaPipe', 'gestures': 7}

@app.post('/recognize')
async def recognize(image: UploadFile = File(...), x_vision_token: str = Header(default='')):
    if not secrets.compare_digest(x_vision_token, TOKEN):
        raise HTTPException(status_code=401, detail='Unauthorized')
    raw = await image.read(2 * 1024 * 1024 + 1)
    if len(raw) > 2 * 1024 * 1024:
        raise HTTPException(status_code=413, detail='Image too large')
    frame = cv2.imdecode(np.frombuffer(raw, dtype=np.uint8), cv2.IMREAD_COLOR)
    if frame is None:
        raise HTTPException(status_code=400, detail='Invalid image')
    if max(frame.shape[:2]) > 1280:
        scale = 1280 / max(frame.shape[:2])
        frame = cv2.resize(frame, None, fx=scale, fy=scale)
    rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
    with lock:
        result = recognizer.recognize(mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb))
    if not result.gestures:
        return {'category': None, 'text_uz': None, 'confidence': 0}
    gesture = result.gestures[0][0]
    return {'category': gesture.category_name,
            'text_uz': LABELS.get(gesture.category_name) if gesture.score >= .8 else None,
            'confidence': round(gesture.score, 4)}
