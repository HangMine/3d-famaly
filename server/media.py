import json
from pathlib import Path
import subprocess
import tempfile
from contextlib import contextmanager
from dataclasses import dataclass

from fastapi import HTTPException
from PIL import Image, ImageOps, UnidentifiedImageError
from pillow_heif import register_heif_opener

from .db import DATA, FILES, uid

register_heif_opener()
MAX_FILE = 256 * 1024 * 1024
Image.MAX_IMAGE_PIXELS = 60_000_000
IMAGE_FORMATS = {
    "JPEG": "image/jpeg",
    "PNG": "image/png",
    "WEBP": "image/webp",
    "GIF": "image/gif",
    "HEIF": "image/heif",
    "AVIF": "image/avif",
    "BMP": "image/bmp",
}


@dataclass
class Item:
    id: str
    kind: str
    mime: str
    name: str
    thumb: bool


def command(args, timeout=120):
    return subprocess.run(
        args,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        check=True,
        timeout=timeout,
    ).stdout


def probe(path):
    data = command(
        [
            "ffprobe",
            "-v",
            "error",
            "-protocol_whitelist",
            "file,pipe",
            "-show_entries",
            "format=duration,format_name:stream=codec_type,codec_name",
            "-of",
            "json",
            str(path),
        ],
        30,
    )
    info = json.loads(data)
    stream = next(s for s in info["streams"] if s["codec_type"] == "video")
    return (
        float(info["format"].get("duration", 0)),
        info["format"]["format_name"],
        stream["codec_name"],
    )


def frame(path, seconds):
    return command(
        [
            "ffmpeg",
            "-nostdin",
            "-v",
            "error",
            "-protocol_whitelist",
            "file,pipe",
            "-ss",
            str(max(0, seconds)),
            "-i",
            str(path),
            "-map",
            "0:v:0",
            "-frames:v",
            "1",
            "-vf",
            "scale=768:768:force_original_aspect_ratio=decrease",
            "-f",
            "image2pipe",
            "-c:v",
            "mjpeg",
            "-threads",
            "1",
            "pipe:1",
        ],
        45,
    )


class Batch:
    """Stage the entire selection, then publish files with the SQLite transaction."""

    def __init__(self, directory):
        self.directory = Path(directory)
        self.published = []

    def prepare(self, stream, name, model=False, trusted=False):
        item_id = uid()
        path = self.directory / item_id
        size = 0
        with path.open("xb") as output:
            while piece := stream.read(1024 * 1024):
                size += len(piece)
                if not trusted and size > MAX_FILE:
                    raise HTTPException(413, "单个文件上限为 256 MB")
                output.write(piece)
        if not size:
            raise HTTPException(422, "文件为空，请重新选择")
        if model:
            with path.open("rb") as f:
                header = f.read(12)
            if (
                header[:8] != b"glTF\x02\x00\x00\x00"
                or int.from_bytes(header[8:], "little") != size
            ):
                raise HTTPException(422, "模型需要完整的 GLB 2.0 文件")
            return Item(item_id, "model", "model/gltf-binary", name, False)
        thumb = self.directory / (item_id + ".jpg")
        try:
            with Image.open(path) as image:
                mime = IMAGE_FORMATS.get(image.format)
                if not mime:
                    raise HTTPException(422, "暂不支持这种照片格式")
                image.draft("RGB", (1280, 1280))
                image = ImageOps.exif_transpose(image)
                image.thumbnail((1280, 1280))
                image.convert("RGB").save(thumb, "JPEG", quality=85)
            return Item(item_id, "photo", mime, name, True)
        except UnidentifiedImageError:
            pass
        except (Image.DecompressionBombError, OSError, ValueError) as error:
            raise HTTPException(422, "这张照片无法解码") from error
        try:
            # Only standalone video containers are accepted; never open playlists supplied as uploads.
            with path.open("rb") as f:
                header = f.read(32)
            if header[4:8] != b"ftyp" and not header.startswith(b"\x1a\x45\xdf\xa3"):
                raise ValueError("container")
            duration, container, codec = probe(path)
            poster = frame(path, min(0.5, duration / 3))
            if not poster:
                poster = frame(path, 0)
            if not poster:
                raise ValueError("missing frame")
            thumb.write_bytes(poster)
            mime = "video/webm" if "webm" in container else "video/mp4"
            if header[8:12] == b"qt  ":
                mime = "video/quicktime"
            if codec not in ("h264", "vp8", "vp9", "av1") or name.lower().endswith(
                ".mov"
            ):
                command(
                    [
                        "ffmpeg",
                        "-nostdin",
                        "-v",
                        "error",
                        "-protocol_whitelist",
                        "file,pipe",
                        "-i",
                        str(path),
                        "-map",
                        "0:v:0",
                        "-map",
                        "0:a?",
                        "-vf",
                        "scale=trunc(iw/2)*2:trunc(ih/2)*2",
                        "-c:v",
                        "libx264",
                        "-preset",
                        "veryfast",
                        "-pix_fmt",
                        "yuv420p",
                        "-c:a",
                        "aac",
                        "-movflags",
                        "+faststart",
                        str(self.directory / (item_id + ".mp4")),
                    ],
                    900,
                )
            return Item(item_id, "video", mime, name, True)
        except (
            subprocess.SubprocessError,
            ValueError,
            KeyError,
            StopIteration,
            OSError,
        ) as error:
            raise HTTPException(
                422, "视频无法读取，请选择 MP4、MOV 或 WebM 文件"
            ) from error

    def add(self, db, item, position, *, story=None, asset=None):
        for path in self.directory.glob(item.id + "*"):
            target = FILES / path.name
            path.replace(target)
            self.published.append(target)
        db.execute(
            """INSERT INTO media(id,story_id,asset_id,kind,name,mime,position,thumb,index_state)
            VALUES (?,?,?,?,?,?,?,?,?)""",
            (
                item.id,
                story,
                asset,
                item.kind,
                item.name[:255],
                item.mime,
                position,
                int(item.thumb),
                "pending" if story and item.kind in ("photo", "video") else "skip",
            ),
        )


@contextmanager
def staged():
    with tempfile.TemporaryDirectory(dir=DATA, prefix="upload-") as directory:
        batch = Batch(directory)
        try:
            yield batch
        except BaseException:
            for path in batch.published:
                path.unlink(missing_ok=True)
            raise
