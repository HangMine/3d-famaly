"""Read-only ai-blog import. Copy one asset and its owner's private story library."""

import argparse
from contextlib import closing
from pathlib import Path
import re
from urllib.parse import unquote, urlsplit

import boto3
from botocore.config import Config
from dotenv import dotenv_values
import pymysql
from pymysql.cursors import DictCursor

from server.db import connect, initialize, uid
from server.media import staged

PEANUT = "fa7b7049-82d1-44ae-b8e5-3479999e4b0e"


def run(env_file, asset_id, include_stories):
    env = dotenv_values(env_file)
    url = urlsplit(env["NUXT_DATABASE_URL"])
    region = env.get("NUXT_S3_REGION", "us-east-1")
    storage = boto3.client(
        "s3",
        endpoint_url=env["NUXT_S3_ENDPOINT"],
        region_name=region,
        aws_access_key_id=env["NUXT_S3_ACCESS_KEY"],
        aws_secret_access_key=env["NUXT_S3_SECRET_KEY"],
        config=Config(
            signature_version="s3v4",
            s3={"addressing_style": "path"},
            connect_timeout=8,
            read_timeout=120,
        ),
    )

    def load(batch, key, name, model=False):
        body = storage.get_object(
            Bucket=env.get("NUXT_S3_BUCKET", "digital-assets"), Key=key
        )["Body"]
        with closing(body):
            return batch.prepare(body, name, model=model, trusted=True)

    initialize()
    source = pymysql.connect(
        host=url.hostname,
        port=url.port or 3306,
        user=unquote(url.username),
        password=unquote(url.password),
        database=url.path[1:],
        cursorclass=DictCursor,
        charset="utf8mb4",
        connect_timeout=10,
    )
    with source, source.cursor() as src:
        src.execute("SET TRANSACTION READ ONLY")
        src.execute("START TRANSACTION WITH CONSISTENT SNAPSHOT")
        src.execute(
            """SELECT a.name,a.model_key,a.poster_key,a.owner_id,u.email,u.name parent_name,ac.password
            FROM assets a JOIN user u ON u.id=a.owner_id JOIN account ac ON ac.user_id=u.id AND ac.provider_id='credential'
            WHERE a.id=%s""",
            (asset_id,),
        )
        item = src.fetchone()
        if not item or not re.fullmatch(
            r"[a-f0-9]{32}:[a-f0-9]{128}", item["password"] or ""
        ):
            raise SystemExit("找不到可迁入的物品所有者及其 ai-blog 邮箱登录信息")
        owner = item["owner_id"]
        with connect() as db:
            db.execute("BEGIN IMMEDIATE")
            found = db.execute(
                "SELECT id,family_id FROM parents WHERE legacy_owner=?", (owner,)
            ).fetchone()
            if found:
                person, family = found
            else:
                if db.execute(
                    "SELECT 1 FROM parents WHERE email=?", (item["email"],)
                ).fetchone():
                    raise SystemExit("目标邮箱已有独立账户，请核对归属")
                person, family = uid(), uid()
                db.execute("INSERT INTO families VALUES (?,?)", (family, "我家的花谷"))
                db.execute(
                    "INSERT INTO parents VALUES (?,?,?,?,?,?)",
                    (
                        person,
                        family,
                        item["email"],
                        item["parent_name"],
                        item["password"],
                        owner,
                    ),
                )
        with connect() as db:
            exists = db.execute(
                "SELECT id FROM assets WHERE family_id=? AND legacy_id=?",
                (family, asset_id),
            ).fetchone()
        if not exists:
            with staged() as batch:
                attachments = []
                if item["poster_key"]:
                    attachments.append(
                        load(batch, item["poster_key"], item["name"] + ".png")
                    )
                if item["model_key"]:
                    attachments.append(
                        load(batch, item["model_key"], item["name"] + ".glb", True)
                    )
                with connect() as db:
                    db.execute("BEGIN IMMEDIATE")
                    if not db.execute(
                        "SELECT id FROM assets WHERE family_id=? AND legacy_id=?",
                        (family, asset_id),
                    ).fetchone():
                        target = uid()
                        db.execute(
                            "INSERT INTO assets VALUES (?,?,?,?,?)",
                            (
                                target,
                                family,
                                item["name"],
                                int(asset_id == PEANUT and bool(item["model_key"])),
                                asset_id,
                            ),
                        )
                        for i, attachment in enumerate(attachments):
                            batch.add(db, attachment, i, asset=target)
        if not include_stories:
            return
        src.execute(
            "SELECT id,source_text,person,occurred_on,UNIX_TIMESTAMP(created_at) created_epoch FROM memories WHERE owner_id=%s ORDER BY created_at",
            (owner,),
        )
        stories = src.fetchall()
        added = skipped = files = 0
        for entry in stories:
            with connect() as db:
                if db.execute(
                    "SELECT 1 FROM stories WHERE owner_id=? AND legacy_id=?",
                    (person, entry["id"]),
                ).fetchone():
                    skipped += 1
                    continue
            media = []
            for query in [
                "SELECT object_key k,file_name n FROM memory_photos WHERE memory_id=%s AND status='uploaded' ORDER BY created_at,id",
                "SELECT object_key k,file_name n FROM memory_recordings WHERE memory_id=%s ORDER BY created_at,id",
                "SELECT object_key k,COALESCE(title,'插画') n FROM memory_versions WHERE memory_id=%s AND status='succeeded' AND object_key IS NOT NULL ORDER BY version_number",
                "SELECT video_key k,'趣忆短片.mp4' n FROM memory_videos WHERE memory_id=%s AND status='succeeded' AND video_key IS NOT NULL ORDER BY created_at,id",
            ]:
                src.execute(query, (entry["id"],))
                media.extend(src.fetchall())
            with staged() as batch:
                attachments = [load(batch, m["k"], m["n"]) for m in media]
                with connect() as db:
                    db.execute("BEGIN IMMEDIATE")
                    if db.execute(
                        "SELECT 1 FROM stories WHERE owner_id=? AND legacy_id=?",
                        (person, entry["id"]),
                    ).fetchone():
                        skipped += 1
                        continue
                    story = uid()
                    db.execute(
                        """INSERT INTO stories(id,family_id,owner_id,note,person,occurred,visibility,created,legacy_id)
                        VALUES (?,?,?,?,?,?,'private',?,?)""",
                        (
                            story,
                            family,
                            person,
                            entry["source_text"],
                            entry["person"] or "",
                            entry["occurred_on"] or "",
                            int(entry["created_epoch"]),
                            entry["id"],
                        ),
                    )
                    for i, attachment in enumerate(attachments):
                        batch.add(db, attachment, i, story=story)
                added += 1
                files += len(attachments)
        print(f"新增 {added} 条私有趣忆、{files} 份媒体，已迁入的 {skipped} 条跳过。")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source-env", type=Path, required=True)
    parser.add_argument("--asset", default=PEANUT)
    parser.add_argument("--with-private-stories", action="store_true")
    args = parser.parse_args()
    run(args.source_env, args.asset, args.with_private_stories)
