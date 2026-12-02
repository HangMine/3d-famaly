"""Private, on-host cross-modal search with the original Chinese-CLIP weights."""

from functools import lru_cache
from io import BytesIO
import logging
import os
import threading

from PIL import Image

from .db import FILES, connect, now
from .media import frame, probe

MODEL = "OFA-Sys/chinese-clip-vit-base-patch16"
REVISION = "36e679e65c2a2fead755ae21162091293ad37834"
lock = threading.RLock()
ready = threading.Event()
wake = threading.Event()
log = logging.getLogger("uvicorn.error")


@lru_cache(maxsize=1)
def engine():
    import torch
    from transformers import ChineseCLIPModel, ChineseCLIPProcessor

    torch.set_num_threads(min(4, os.cpu_count() or 1))
    device = "cuda" if torch.cuda.is_available() else "cpu"
    # Prefer an already installed snapshot; a family can run offline after first setup.
    options = {"revision": REVISION, "local_files_only": True}
    try:
        processor = ChineseCLIPProcessor.from_pretrained(MODEL, **options)
        model = ChineseCLIPModel.from_pretrained(MODEL, **options)
    except OSError:
        options["local_files_only"] = False
        processor = ChineseCLIPProcessor.from_pretrained(MODEL, **options)
        model = ChineseCLIPModel.from_pretrained(MODEL, **options)
    return torch, processor, model.eval().to(device), device


def encode(*, images=None, text=None):
    with lock:
        torch, processor, model, device = engine()
        with torch.inference_mode():
            if images is not None:
                pixels = processor(images=images, return_tensors="pt").pixel_values.to(
                    device
                )
                vector = model.get_image_features(pixel_values=pixels)
            else:
                tokens = processor(
                    text=[text],
                    padding=True,
                    truncation=True,
                    max_length=52,
                    return_tensors="pt",
                ).to(device)
                # Chinese-CLIP projects the unpooled CLS token in its joint forward pass.
                vector = model.text_projection(
                    model.text_model(**tokens).last_hidden_state[:, 0, :]
                )
            return (
                torch.nn.functional.normalize(vector, dim=-1)
                .cpu()
                .numpy()
                .astype("float32")
            )


@lru_cache(maxsize=64)
def text_vector(query):
    return encode(text=query)[0]


def index_one(item):
    if item["kind"] == "photo":
        with Image.open(FILES / (item["id"] + ".jpg")) as image:
            values = encode(images=[image.convert("RGB")])
    else:
        path = FILES / item["id"]
        duration, _, _ = probe(path)
        # Cover the full clip, grouping sampled frames into the same video result.
        count = min(12, max(1, int(duration / 3) + 1))
        images = []
        for i in range(count):
            data = frame(path, duration * (i + 0.5) / count)
            if data:
                images.append(Image.open(BytesIO(data)).convert("RGB"))
        if not images:
            with Image.open(FILES / (item["id"] + ".jpg")) as image:
                images.append(image.convert("RGB"))
        values = encode(images=images)
    with connect() as db:
        db.execute("DELETE FROM vectors WHERE media_id=?", (item["id"],))
        db.executemany(
            "INSERT INTO vectors VALUES (?,?,?)",
            [(item["id"], i, v.tobytes()) for i, v in enumerate(values)],
        )
        db.execute("UPDATE media SET index_state='ready' WHERE id=?", (item["id"],))
    ready.set()


def worker(stop):
    while not stop.is_set():
        with connect() as db:
            item = db.execute(
                """SELECT id,kind,attempts FROM media WHERE index_state='pending' AND next_try<=?
                ORDER BY attempts,rowid DESC LIMIT 1""",
                (now(),),
            ).fetchone()
        if not item:
            wake.wait(3)
            wake.clear()
            continue
        try:
            index_one(item)
        except Exception as error:
            log.warning("Visual indexing deferred (%s)", type(error).__name__)
            with connect() as db:
                db.execute(
                    "UPDATE media SET next_try=?,attempts=attempts+1 WHERE id=?",
                    (now() + min(3600, 30 * 2 ** min(item["attempts"], 7)), item["id"]),
                )
