from datetime import date
import re
from typing import Annotated

import numpy as np
from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from . import vision
from .auth import current_session, parent, who
from .db import FILES, connect, now, uid, visible
from .media import staged

router = APIRouter(prefix="/api")


def owned_asset(db, asset_id, actor):
    if (
        asset_id
        and not db.execute(
            "SELECT 1 FROM assets WHERE id=? AND family_id=?",
            (asset_id, actor["family_id"]),
        ).fetchone()
    ):
        raise HTTPException(404, "找不到这件物品")
    return asset_id or None


def media_info(db, column, ids):
    if not ids:
        return {}
    slots = ",".join("?" * len(ids))
    rows = db.execute(
        f"""SELECT m.id,m.kind,m.name,m.thumb,m.index_state,m.{column} owner,
            EXISTS(SELECT 1 FROM meadow p WHERE p.media_id=m.id) pinned
            FROM media m WHERE m.{column} IN ({slots}) ORDER BY position,id""",
        ids,
    )
    mapped = {}
    for row in rows:
        item = dict(row)
        mapped.setdefault(item.pop("owner"), []).append(item)
    return mapped


def with_media(db, rows, column):
    rows = [dict(row) for row in rows]
    mapped = media_info(db, column, [r["id"] for r in rows])
    for row in rows:
        row["media"] = mapped.get(row["id"], [])
    return rows


STORY_SELECT = """SELECT s.id,s.note,s.person,s.occurred,s.visibility,s.asset_id,s.created,p.name author,
        a.name asset,s.owner_id FROM stories s JOIN parents p ON p.id=s.owner_id
        LEFT JOIN assets a ON a.id=s.asset_id WHERE """


@router.get("/stories")
def stories(actor=Depends(who), asset: str = "", offset: int = Query(0, ge=0)):
    where, args = visible(actor)
    if asset:
        where += " AND s.asset_id=?"
        args.append(asset)
    with connect() as db:
        rows = db.execute(
            STORY_SELECT
            + where
            + " ORDER BY s.occurred DESC,s.created DESC,s.id LIMIT 41 OFFSET ?",
            [*args, offset],
        ).fetchall()
        return {"items": with_media(db, rows[:40], "story_id"), "more": len(rows) > 40}


def clean_fields(note, person, occurred, visibility):
    if (
        visibility not in ("private", "family")
        or len(note) > 20000
        or len(person) > 100
    ):
        raise HTTPException(422, "请检查记录内容和可见范围")
    try:
        return (
            date.fromisoformat(occurred).isoformat()
            if occurred
            else date.today().isoformat()
        )
    except ValueError:
        raise HTTPException(422, "请选择有效日期")


@router.post("/stories", status_code=201)
def create_story(
    note: Annotated[str, Form()] = "",
    person: Annotated[str, Form()] = "",
    occurred: Annotated[str, Form()] = "",
    visibility: Annotated[str, Form()] = "private",
    asset_id: Annotated[str, Form()] = "",
    request_id: Annotated[str, Form(min_length=8, max_length=80)] = "",
    files: Annotated[list[UploadFile] | None, File()] = None,
    actor=Depends(parent),
):
    day = clean_fields(note, person, occurred, visibility)
    files = files or []
    if len(files) > 24 or (not files and not note.strip()):
        raise HTTPException(422, "请写下一句话或选择 1 至 24 个文件")
    if not request_id:
        raise HTTPException(422, "缺少本次保存标识，请重新打开记录页")
    with connect() as db:
        existing = db.execute(
            "SELECT id FROM stories WHERE owner_id=? AND request_id=?",
            (actor["id"], request_id),
        ).fetchone()
        if existing:
            return {"id": existing[0]}
        owned_asset(db, asset_id, actor)
    with staged() as batch:
        items = [batch.prepare(f.file, f.filename or "影像") for f in files]
        with connect() as db:
            db.execute("BEGIN IMMEDIATE")
            existing = db.execute(
                "SELECT id FROM stories WHERE owner_id=? AND request_id=?",
                (actor["id"], request_id),
            ).fetchone()
            if existing:
                return {"id": existing[0]}
            story = uid()
            db.execute(
                """INSERT INTO stories(id,family_id,owner_id,note,person,occurred,visibility,asset_id,created,request_id,shared_at)
                VALUES (?,?,?,?,?,?,?,?,?,?,?)""",
                (
                    story,
                    actor["family_id"],
                    actor["id"],
                    note.strip(),
                    person.strip(),
                    day,
                    visibility,
                    owned_asset(db, asset_id, actor),
                    now(),
                    request_id,
                    now() if visibility == "family" else None,
                ),
            )
            for i, item in enumerate(items):
                batch.add(db, item, i, story=story)
    vision.wake.set()
    return {"id": story}


class StoryEdit(BaseModel):
    note: str = Field(max_length=20000)
    person: str = Field(default="", max_length=100)
    occurred: str
    visibility: str
    asset_id: str = ""


@router.patch("/stories/{story_id}")
def edit_story(story_id: str, data: StoryEdit, actor=Depends(parent)):
    day = (
        clean_fields(data.note, data.person, data.occurred, data.visibility)
        if data.occurred
        else ""
    )
    if data.visibility not in ("private", "family"):
        raise HTTPException(422, "请选择可见范围")
    with connect() as db:
        db.execute("BEGIN IMMEDIATE")
        if (
            not data.note.strip()
            and not db.execute(
                "SELECT 1 FROM media WHERE story_id=?", (story_id,)
            ).fetchone()
        ):
            raise HTTPException(422, "请写下一句话")
        updated = db.execute(
            """UPDATE stories SET note=?,person=?,occurred=?,visibility=?,asset_id=?,
                shared_at=CASE WHEN ?='private' THEN NULL WHEN visibility='private' OR asset_id IS NOT ? THEN ? ELSE shared_at END
            WHERE id=? AND owner_id=? AND family_id=?""",
            (
                data.note.strip(),
                data.person.strip(),
                day,
                data.visibility,
                owned_asset(db, data.asset_id, actor),
                data.visibility,
                data.asset_id or None,
                now(),
                story_id,
                actor["id"],
                actor["family_id"],
            ),
        ).rowcount
        if not updated:
            raise HTTPException(404, "只能修改自己的记录")
        if data.visibility == "private":
            db.execute(
                "DELETE FROM meadow WHERE media_id IN (SELECT id FROM media WHERE story_id=?)",
                (story_id,),
            )
    return {"id": story_id}


@router.get("/stories/{story_id}")
def story_detail(story_id: str, actor=Depends(who)):
    where, args = visible(actor)
    with connect() as db:
        row = db.execute(
            STORY_SELECT + where + " AND s.id=?", [*args, story_id]
        ).fetchone()
        if not row:
            raise HTTPException(404, "找不到这条记录")
        return with_media(db, [row], "story_id")[0]


def family_assets(db, family):
    rows = db.execute(
        """SELECT a.id,a.name,a.ride,
        (SELECT s.id FROM stories s WHERE s.asset_id=a.id AND s.family_id=a.family_id AND s.visibility='family'
         ORDER BY s.shared_at DESC,s.rowid DESC LIMIT 1) latest_story
        FROM assets a WHERE a.family_id=? ORDER BY a.rowid""",
        (family,),
    )
    return with_media(db, rows, "asset_id")


@router.get("/assets")
def assets(actor=Depends(who)):
    with connect() as db:
        return family_assets(db, actor["family_id"])


@router.post("/assets", status_code=201)
def create_asset(
    name: Annotated[str, Form(min_length=1, max_length=100)],
    photo: Annotated[UploadFile, File()],
    actor=Depends(parent),
):
    if not name.strip():
        raise HTTPException(422, "请给物品起个名字")
    with staged() as batch:
        item = batch.prepare(photo.file, photo.filename or "物品照片")
        if item.kind != "photo":
            raise HTTPException(422, "请选择一张物品照片")
        with connect() as db:
            asset = uid()
            db.execute(
                "INSERT INTO assets(id,family_id,name) VALUES (?,?,?)",
                (asset, actor["family_id"], name.strip()),
            )
            batch.add(db, item, 0, asset=asset)
    return {"id": asset}


@router.get("/media/{media_id}")
def media_file(
    media_id: str, thumb: bool = False, original: bool = False, actor=Depends(who)
):
    where, args = visible(actor)
    with connect() as db:
        row = db.execute(
            """SELECT m.* FROM media m LEFT JOIN stories s ON s.id=m.story_id
            LEFT JOIN assets a ON a.id=m.asset_id WHERE m.id=? AND (a.family_id=? OR ("""
            + where
            + "))",
            [media_id, actor["family_id"], *args],
        ).fetchone()
    if not row:
        raise HTTPException(404, "找不到这个文件")
    path = FILES / row["id"]
    mime = row["mime"]
    if thumb and row["thumb"]:
        path = FILES / (media_id + ".jpg")
        mime = "image/jpeg"
    elif not original and (FILES / (media_id + ".mp4")).is_file():
        path = FILES / (media_id + ".mp4")
        mime = "video/mp4"
    elif not original and mime in ("image/heif", "image/bmp"):
        path = FILES / (media_id + ".jpg")
        mime = "image/jpeg"
    if not path.is_file():
        raise HTTPException(404, "文件暂不可用")
    return FileResponse(
        path,
        media_type=mime,
        filename=row["name"] if original else None,
        content_disposition_type="attachment" if original else "inline",
    )


def family_meadow(db, family):
    return [
        dict(r)
        for r in db.execute(
            """SELECT m.id,m.story_id,m.name,s.note FROM meadow p
            JOIN media m ON m.id=p.media_id JOIN stories s ON s.id=m.story_id
            WHERE s.family_id=? AND s.visibility='family' ORDER BY p.placed DESC,p.rowid DESC""",
            (family,),
        )
    ]


@router.get("/meadow")
def meadow(actor=Depends(who)):
    with connect() as db:
        return family_meadow(db, actor["family_id"])


@router.get("/scene")
def scene(actor=Depends(current_session)):
    if not actor:
        return {"member": None, "assets": [], "meadow": []}
    with connect() as db:
        db.execute("BEGIN")
        return {
            "member": actor,
            "assets": family_assets(db, actor["family_id"]),
            "meadow": family_meadow(db, actor["family_id"]),
        }


@router.put("/meadow/{media_id}")
def place(media_id: str, actor=Depends(parent)):
    with connect() as db:
        db.execute("BEGIN IMMEDIATE")
        item = db.execute(
            """SELECT 1 FROM media m JOIN stories s ON s.id=m.story_id
            WHERE m.id=? AND m.kind='photo' AND s.family_id=? AND s.visibility='family'""",
            (media_id, actor["family_id"]),
        ).fetchone()
        if not item:
            raise HTTPException(404, "请先把这张照片所在的记录放进家庭花谷")
        db.execute("INSERT OR IGNORE INTO meadow VALUES (?,?)", (media_id, now()))
    return {"ok": True}


@router.delete("/meadow/{media_id}")
def unplace(media_id: str, actor=Depends(parent)):
    with connect() as db:
        db.execute(
            """DELETE FROM meadow WHERE media_id=? AND media_id IN (SELECT m.id FROM media m
            JOIN stories s ON m.story_id=s.id WHERE s.family_id=?)""",
            (media_id, actor["family_id"]),
        )
    return {"ok": True}


@router.get("/search")
def search(q: str = Query(min_length=1, max_length=160), actor=Depends(who)):
    where, args = visible(actor)
    query = q.strip().casefold()
    phrase = re.sub(
        r"^(帮我|请|找出|找找|找|看看)+|(?:的)?(照片|视频|故事|回忆|记录)$", "", query
    ).strip(" 的")
    if not query:
        return {"items": [], "pending": 0}
    kind = "video" if "视频" in query else "photo" if "照片" in query else None
    with connect() as db:
        rows = {r["id"]: dict(r) for r in db.execute(STORY_SELECT + where, args)}
        scope = where + (" AND m.kind=?" if kind else "")
        fields = [*args, kind] if kind else args
        media = db.execute(
            "SELECT m.id,m.story_id,m.index_state FROM media m JOIN stories s ON m.story_id=s.id WHERE "
            + scope,
            fields,
        ).fetchall()
        embeddings = db.execute(
            """SELECT m.story_id,m.id,v.embedding FROM vectors v JOIN media m ON m.id=v.media_id
            JOIN stories s ON s.id=m.story_id WHERE """
            + scope,
            fields,
        ).fetchall()
        by_story = {m["story_id"]: m["id"] for m in reversed(media)}
        hits = {}
        for key, row in rows.items():
            if kind and key not in by_story:
                continue
            fields_text = " ".join(
                str(row[f] or "") for f in ("note", "person", "occurred", "asset")
            ).casefold()
            asset = row["asset"] or ""
            if (
                (phrase and phrase in fields_text)
                or (asset and asset in query)
                or (not phrase and kind)
            ):
                hits[key] = (2.0, by_story.get(key))
        available = True
        if embeddings:
            try:
                vector = vision.text_vector(phrase or query)
            except (RuntimeError, OSError, ValueError):
                available = False
            else:
                matrix = np.stack(
                    [
                        np.frombuffer(r["embedding"], dtype=np.float32)
                        for r in embeddings
                    ]
                )
                scores = matrix @ vector
                # The Chinese-CLIP encoder gives unrelated frames a positive cosine
                # too. Require a descriptive match above the generic-photo baseline.
                baselines = matrix @ vision.text_vector("这是一张照片")
                for row, score, baseline in zip(embeddings, scores, baselines):
                    key = row["story_id"]
                    if (
                        score >= 0.38
                        and score >= baseline + 0.01
                        and score > hits.get(key, (-1, None))[0]
                    ):
                        hits[key] = (float(score), row["id"])
        keys = sorted(
            hits, key=lambda k: (hits[k][0], rows[k]["occurred"]), reverse=True
        )[:60]
        items = with_media(db, [rows[k] for k in keys], "story_id")
        for row in items:
            row["matchMedia"] = hits[row["id"]][1]
        return {
            "items": items,
            "pending": sum(r["index_state"] == "pending" for r in media),
            "visualAvailable": available,
        }
