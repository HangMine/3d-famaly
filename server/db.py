"""One private SQLite database and media directory per installation."""

import hashlib
import os
from pathlib import Path
import secrets
import sqlite3
import time
from contextlib import contextmanager

ROOT = Path(__file__).resolve().parents[1]
DATA = Path(os.environ.get("VALLEY_DATA", ROOT / ".data")).resolve()
FILES = DATA / "media"


def uid():
    return secrets.token_hex(16)


def token_hash(value):
    return hashlib.sha256(value.encode()).hexdigest()


def now():
    return int(time.time())


@contextmanager
def connect():
    db = sqlite3.connect(DATA / "valley.sqlite3", timeout=30)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA foreign_keys=ON")
    try:
        with db:
            yield db
    finally:
        db.close()


def initialize():
    FILES.mkdir(parents=True, exist_ok=True)
    with connect() as db:
        db.execute("PRAGMA journal_mode=WAL")
        db.executescript(
            (Path(__file__).with_name("schema.sql")).read_text(encoding="utf8")
        )
        db.execute("BEGIN IMMEDIATE")
        if "shared_at" not in {
            row["name"] for row in db.execute("PRAGMA table_info(stories)")
        }:
            db.execute("ALTER TABLE stories ADD COLUMN shared_at INTEGER")
            db.execute("UPDATE stories SET shared_at=created WHERE visibility='family'")
        db.execute(
            "CREATE INDEX IF NOT EXISTS shared_asset_stories ON stories(asset_id,shared_at DESC) WHERE visibility='family'"
        )


def visible(actor, alias="s"):
    """Used for story lists, direct media, the meadow and semantic search."""
    if actor["mode"] == "child":
        return f"{alias}.family_id=? AND {alias}.visibility='family'", [
            actor["family_id"]
        ]
    return (
        f"{alias}.family_id=? AND ({alias}.visibility='family' OR {alias}.owner_id=?)",
        [actor["family_id"], actor["id"]],
    )
