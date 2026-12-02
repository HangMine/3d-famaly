import io
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient
from PIL import Image

from server import auth, db, library, media, vision
from server.app import app


class FamilyFlow(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        data = Path(tmp.name)
        for module in (db, media):
            ctx = patch.object(module, "DATA", data)
            ctx.start()
            self.addCleanup(ctx.stop)
        for module in (db, media, library, vision):
            ctx = patch.object(module, "FILES", data / "media")
            ctx.start()
            self.addCleanup(ctx.stop)
        db.initialize()
        auth.attempts.clear()
        self.a, self.b, self.other = (TestClient(app) for _ in range(3))
        for client in (self.a, self.b, self.other):
            self.addCleanup(client.close)
        self.register(self.a, "a")
        self.register(self.other, "other")
        invite = self.a.post("/api/invites").json()["invite"]
        self.register(self.b, "b", invite)
        raw = io.BytesIO()
        Image.new("RGB", (16, 16), "green").save(raw, "PNG")
        self.picture = raw.getvalue()

    def register(self, client, name, invite=""):
        response = client.post(
            "/api/register",
            json={
                "email": name + "@example.test",
                "password": "test-password",
                "name": name,
                "invite": invite,
            },
        )
        self.assertEqual(response.status_code, 201, response.text)

    def record(
        self, visibility="family", request_id="same-request", client=None, extra=None
    ):
        fields = {
            "note": "周末的故事",
            "visibility": visibility,
            "request_id": request_id,
            **(extra or {}),
        }
        return (client or self.a).post(
            "/api/stories",
            data=fields,
            files=[
                ("files", ("one.png", self.picture, "image/png")),
                ("files", ("two.png", self.picture, "image/png")),
            ],
        )

    def test_owner_family_recall_and_child_confirmation(self):
        private = self.record("private", "private-story").json()["id"]
        shared = self.record().json()["id"]
        mine = self.a.get("/api/stories/" + private).json()
        self.assertEqual(len(mine["media"]), 2)
        for client in (self.b, self.other):
            self.assertEqual(client.get("/api/stories/" + private).status_code, 404)
            self.assertEqual(
                client.get("/api/media/" + mine["media"][0]["id"]).status_code, 404
            )
        shared_media = self.b.get("/api/stories/" + shared).json()["media"][0]["id"]
        self.assertEqual(
            self.b.get("/api/media/" + shared_media + "?thumb=1").status_code, 200
        )
        self.assertEqual(self.other.get("/api/media/" + shared_media).status_code, 404)
        self.assertEqual(self.a.put("/api/meadow/" + shared_media).status_code, 200)
        self.assertEqual(len(self.b.get("/api/meadow").json()), 1)
        self.assertEqual(self.other.get("/api/meadow").json(), [])
        self.assertEqual(self.a.post("/api/child").status_code, 200)
        self.assertEqual(self.a.get("/api/stories/" + private).status_code, 404)
        self.assertEqual(self.a.post("/api/invites").status_code, 403)
        self.assertEqual(
            self.a.post("/api/unlock", json={"password": "test-password"}).status_code,
            200,
        )
        edit = {"note": "周末的故事", "visibility": "private", "occurred": "2026-11-30"}
        self.assertEqual(
            self.b.patch("/api/stories/" + shared, json=edit).status_code, 404
        )
        self.assertEqual(
            self.a.patch("/api/stories/" + shared, json=edit).status_code, 200
        )
        self.assertEqual(self.b.get("/api/meadow").json(), [])
        self.assertEqual(self.b.get("/api/media/" + shared_media).status_code, 404)

    def test_retry_and_invalid_selection_are_atomic(self):
        first = self.record().json()
        self.assertEqual(self.record().json(), first)
        self.assertEqual(len(self.a.get("/api/stories").json()["items"]), 1)
        prior = set(db.FILES.iterdir())
        bad = self.a.post(
            "/api/stories",
            data={"request_id": "distinct-request"},
            files=[
                ("files", ("one.png", self.picture, "image/png")),
                ("files", ("unreadable.jpg", b"broken", "image/jpeg")),
            ],
        )
        self.assertEqual(bad.status_code, 422)
        self.assertEqual(set(db.FILES.iterdir()), prior)
        self.assertEqual(len(self.a.get("/api/stories").json()["items"]), 1)

    def test_assets_and_name_search_follow_family_visibility(self):
        obj = self.a.post(
            "/api/assets",
            data={"name": "花生车"},
            files={"photo": ("car.png", self.picture, "image/png")},
        ).json()["id"]
        self.assertEqual(self.other.get("/api/assets").json(), [])
        self.assertEqual(
            self.record(client=self.other, extra={"asset_id": obj}).status_code, 404
        )
        shared = self.record(extra={"asset_id": obj}).json()["id"]
        self.record("private", "private-asset-story", extra={"asset_id": obj})
        self.assertEqual(
            [
                s["id"]
                for s in self.b.get(
                    "/api/search", params={"q": "找花生车的故事"}
                ).json()["items"]
            ],
            [shared],
        )
        self.assertEqual(
            self.other.get("/api/search", params={"q": "找花生车的故事"}).json()[
                "items"
            ],
            [],
        )

    def test_invite_consumed_once_and_login_works(self):
        self.a.post("/api/logout")
        self.assertEqual(self.a.get("/api/me").status_code, 401)
        self.assertEqual(
            self.a.post(
                "/api/login",
                json={"email": "a@example.test", "password": "test-password"},
            ).status_code,
            200,
        )
        token = self.a.post("/api/invites").json()["invite"]
        self.register(self.other, "c", token)
        result = self.b.post(
            "/api/register",
            json={
                "email": "d@example.test",
                "password": "test-password",
                "name": "D",
                "invite": token,
            },
        )
        self.assertEqual(result.status_code, 400)

    def test_scene_updates_only_when_a_story_is_shared_with_that_family(self):
        obj = self.a.post(
            "/api/assets",
            data={"name": "风车"},
            files={"photo": ("piece.png", self.picture, "image/png")},
        ).json()["id"]
        story = self.record("private", "scene-private", extra={"asset_id": obj}).json()[
            "id"
        ]
        self.assertIsNone(self.b.get("/api/scene").json()["assets"][0]["latest_story"])
        edit = {
            "asset_id": obj,
            "occurred": "2026-12-02",
            "visibility": "family",
            "note": "周末",
        }
        self.a.patch("/api/stories/" + story, json=edit).raise_for_status()
        photo = self.b.get("/api/stories/" + story).json()["media"][0]["id"]
        self.a.put("/api/meadow/" + photo).raise_for_status()
        scene = self.b.get("/api/scene").json()
        self.assertEqual(scene["assets"][0]["latest_story"], story)
        self.assertEqual(scene["meadow"][0]["id"], photo)
        self.assertEqual(self.other.get("/api/scene").json()["assets"], [])
        self.a.patch(
            "/api/stories/" + story, json={**edit, "visibility": "private"}
        ).raise_for_status()
        after = self.b.get("/api/scene").json()
        self.assertIsNone(after["assets"][0]["latest_story"])
        self.assertEqual(after["meadow"], [])
