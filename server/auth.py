from collections import defaultdict, deque
import hashlib
import hmac
import os
import re
import secrets
import threading
import unicodedata

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field

from .db import connect, now, token_hash, uid

router = APIRouter(prefix="/api")
COOKIE = "valley_session"
EMAIL = re.compile(r"[^\s@]+@[^\s@]+\.[^\s@]+")
attempts = defaultdict(deque)
attempt_lock = threading.Lock()


def limit(request):
    address = request.client.host if request.client else "local"
    with attempt_lock:
        cutoff = now() - 300
        if len(attempts) > 1024:
            for key in list(attempts):
                if not attempts[key] or attempts[key][-1] < cutoff:
                    del attempts[key]
        times = attempts[address]
        while times and times[0] < cutoff:
            times.popleft()
        if len(times) >= 36:
            raise HTTPException(429, "请稍后再试")
        times.append(now())


def password_hash(password, salt=None):
    # Matches ai-blog's Better Auth password encoding so migrated parents can sign in.
    salt = salt or secrets.token_hex(16)
    value = unicodedata.normalize("NFKC", password).encode()
    key = hashlib.scrypt(
        value, salt=salt.encode(), n=16384, r=16, p=1, dklen=64, maxmem=67108864
    )
    return salt + ":" + key.hex()


def matches(password, stored):
    return hmac.compare_digest(password_hash(password, stored.split(":")[0]), stored)


def session(db, request, response, user_id, mode):
    token = secrets.token_urlsafe(32)
    previous = request.cookies.get(COOKIE, "")
    db.execute(
        "DELETE FROM sessions WHERE digest=? OR expires<=?",
        (token_hash(previous), now()),
    )
    db.execute(
        "INSERT INTO sessions VALUES (?,?,?,?)",
        (token_hash(token), user_id, mode, now() + 30 * 86400),
    )
    response.set_cookie(
        COOKIE,
        token,
        httponly=True,
        samesite="lax",
        secure=(request.url.scheme == "https" or os.environ.get("VALLEY_HTTPS") == "1"),
        max_age=30 * 86400,
        path="/",
    )


@router.get("/session")
def current_session(request: Request):
    with connect() as db:
        row = db.execute(
            """SELECT p.id,p.family_id,p.name,f.name family,s.mode
            FROM sessions s JOIN parents p ON p.id=s.parent_id JOIN families f ON f.id=p.family_id
            WHERE s.digest=? AND s.expires>?""",
            (token_hash(request.cookies.get(COOKIE, "")), now()),
        ).fetchone()
    return dict(row) if row else None


def who(actor=Depends(current_session)):
    if not actor:
        raise HTTPException(401, "请先进入家庭花谷")
    return actor


def parent(actor=Depends(who)):
    if actor["mode"] != "parent":
        raise HTTPException(403, "请家长确认")
    return actor


class Credentials(BaseModel):
    email: str = Field(min_length=3, max_length=254)
    password: str = Field(min_length=1, max_length=256)


class Register(Credentials):
    name: str = Field(min_length=1, max_length=60)
    family: str = Field(default="", max_length=80)
    invite: str = Field(default="", max_length=160)


class Unlock(BaseModel):
    password: str = Field(min_length=1, max_length=256)


@router.get("/me")
def me(actor=Depends(who)):
    return actor


@router.post("/register", status_code=201)
def register(data: Register, request: Request, response: Response):
    limit(request)
    email = data.email.strip().lower()
    if not EMAIL.fullmatch(email) or len(data.password) < 8 or not data.name.strip():
        raise HTTPException(422, "请填写称呼、有效邮箱和至少 8 位的密码")
    encoded = password_hash(data.password)
    with connect() as db:
        db.execute("BEGIN IMMEDIATE")
        if db.execute("SELECT 1 FROM parents WHERE email=?", (email,)).fetchone():
            raise HTTPException(409, "这个邮箱已注册，请登录")
        if data.invite:
            invite = db.execute(
                "DELETE FROM invites WHERE digest=? AND expires>? RETURNING family_id",
                (token_hash(data.invite), now()),
            ).fetchone()
            if not invite:
                raise HTTPException(400, "邀请已使用或已过期")
            family = invite[0]
        else:
            family = uid()
            db.execute(
                "INSERT INTO families VALUES (?,?)",
                (family, data.family.strip() or data.name.strip() + "的花谷"),
            )
        person = uid()
        db.execute(
            "INSERT INTO parents(id,family_id,email,name,password_hash) VALUES (?,?,?,?,?)",
            (person, family, email, data.name.strip(), encoded),
        )
        session(db, request, response, person, "parent")
    return {"ok": True}


@router.post("/login")
def login(data: Credentials, request: Request, response: Response):
    limit(request)
    with connect() as db:
        row = db.execute(
            "SELECT id,password_hash FROM parents WHERE email=?", (data.email.strip(),)
        ).fetchone()
        if (
            not matches(
                data.password,
                row["password_hash"] if row else "0" * 32 + ":" + "0" * 128,
            )
            or not row
        ):
            raise HTTPException(401, "邮箱或密码不正确")
        session(db, request, response, row["id"], "parent")
    return {"ok": True}


@router.post("/logout")
def logout(request: Request, response: Response):
    with connect() as db:
        db.execute(
            "DELETE FROM sessions WHERE digest=?",
            (token_hash(request.cookies.get(COOKIE, "")),),
        )
    response.delete_cookie(COOKIE, path="/")
    return {"ok": True}


@router.post("/invites")
def invite(actor=Depends(parent)):
    code = secrets.token_urlsafe(24)
    with connect() as db:
        db.execute("DELETE FROM invites WHERE expires<=?", (now(),))
        db.execute(
            "INSERT INTO invites VALUES (?,?,?)",
            (token_hash(code), actor["family_id"], now() + 86400),
        )
    return {"invite": code}


@router.post("/child")
def child(request: Request, response: Response, actor=Depends(parent)):
    with connect() as db:
        session(db, request, response, actor["id"], "child")
    return {"ok": True}


@router.post("/unlock")
def unlock(data: Unlock, request: Request, response: Response, actor=Depends(who)):
    limit(request)
    with connect() as db:
        row = db.execute(
            "SELECT password_hash FROM parents WHERE id=?", (actor["id"],)
        ).fetchone()
        if not matches(data.password, row[0]):
            raise HTTPException(403, "密码不正确")
        session(db, request, response, actor["id"], "parent")
    return {"ok": True}
