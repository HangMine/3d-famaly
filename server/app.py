from contextlib import asynccontextmanager
import os
import threading
from urllib.parse import urlsplit

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from . import auth, library, vision
from .db import ROOT, initialize


@asynccontextmanager
async def lifespan(app):
    initialize()
    stop = threading.Event()
    thread = threading.Thread(target=vision.worker, args=(stop,), daemon=True)
    if os.environ.get("VALLEY_INDEX", "1") != "0":
        thread.start()
    yield
    stop.set()
    vision.wake.set()
    if thread.is_alive():
        thread.join(timeout=5)


app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
app.include_router(auth.router)
app.include_router(library.router)


@app.middleware("http")
async def protections(request: Request, call_next):
    origin = request.headers.get("origin")
    if (
        request.method not in ("GET", "HEAD", "OPTIONS")
        and origin
        and urlsplit(origin).netloc != request.headers.get("host")
    ):
        return JSONResponse({"detail": "请从当前花谷页面操作"}, status_code=403)
    size = request.headers.get("content-length")
    if size and size.isdigit() and int(size) > 1024**3:
        return JSONResponse(
            {"detail": "本次选择总计超过 1 GB，请分次添加"}, status_code=413
        )
    res = await call_next(request)
    res.headers["X-Content-Type-Options"] = "nosniff"
    res.headers["Referrer-Policy"] = "same-origin"
    res.headers["X-Frame-Options"] = "SAMEORIGIN"
    if request.url.path.startswith("/api"):
        res.headers["Cache-Control"] = "private, no-store"
    return res


@app.get("/api/health")
def health():
    return {"status": "ok"}


dist = ROOT / "dist"
if dist.is_dir():
    app.mount("/assets", StaticFiles(directory=dist / "assets"), name="assets")


@app.get("/{path:path}")
def entry(path: str):
    if path in ("", "record", "cottage", "workshop", "family", "search", "invite"):
        return FileResponse(dist / "index.html", headers={"Cache-Control": "no-cache"})
    if path.startswith("world/") or path in ("valley.webp", "favicon.ico"):
        file = (dist / path).resolve()
        if file.is_relative_to(dist) and file.is_file():
            return FileResponse(file)
    raise HTTPException(404, "找不到这个地方")
