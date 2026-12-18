"""
Tests for the feedback / user-reviews API.

Run from the AQI_Backend folder:
    pip install pytest httpx
    pytest test_feedback_api.py -v

Uses an in-memory SQLite database, so your real database is never touched.
"""
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from auth.jwt_handler import create_access_token
from database.models import Base, Profile, UserFeedback
from database.postgres import get_db
from routes.feedback_routes import router, ADMIN_SECRET


@pytest.fixture()
def env():
    engine = create_engine(
        "sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool
    )
    Base.metadata.create_all(bind=engine)
    Session = sessionmaker(bind=engine, autoflush=False)

    db = Session()
    alice = Profile(username="Alice", email="alice@example.com", password_hash="x", age=30, has_health_condition=False)
    bob = Profile(username="Bob", email="bob@example.com", password_hash="x", age=31, has_health_condition=False)
    db.add_all([alice, bob])
    db.commit()
    db.close()

    app = FastAPI()
    app.include_router(router)

    def _get_db():
        s = Session()
        try:
            yield s
        finally:
            s.close()

    app.dependency_overrides[get_db] = _get_db
    client = TestClient(app)
    auth = lambda email: {"Authorization": f"Bearer {create_access_token({'sub': email})}"}
    return client, Session, auth("alice@example.com"), auth("bob@example.com")


def test_submit_as_logged_in_user_uses_profile_name(env):
    client, _, alice, _ = env
    r = client.post("/feedback/submit", json={"rating": 5, "feedback_text": "  Great app  "}, headers=alice)
    assert r.status_code == 201
    body = r.json()
    assert body["username"] == "Alice"          # taken from the account, not the request
    assert body["feedback_text"] == "Great app"  # trimmed
    assert body["is_owner"] is True and body["is_guest"] is False
    assert body["created_at"]


def test_logged_in_user_cannot_spoof_username(env):
    client, _, alice, _ = env
    r = client.post("/feedback/submit", json={"rating": 4, "feedback_text": "hi", "username": "Mallory"}, headers=alice)
    assert r.json()["username"] == "Alice"


def test_guest_must_provide_name(env):
    client, *_ = env
    r = client.post("/feedback/submit", json={"rating": 4, "feedback_text": "hello"})
    assert r.status_code == 422
    r = client.post("/feedback/submit", json={"rating": 4, "feedback_text": "hello", "username": "   "})
    assert r.status_code == 422
    r = client.post("/feedback/submit", json={"rating": 4, "feedback_text": "hello", "username": "Guesty"})
    assert r.status_code == 201
    assert r.json()["username"] == "Guesty" and r.json()["is_guest"] is True


@pytest.mark.parametrize("payload", [
    {"rating": 0, "feedback_text": "x"},
    {"rating": 6, "feedback_text": "x"},
    {"rating": 3, "feedback_text": ""},
    {"rating": 3, "feedback_text": "     "},
    {"rating": 3},
    {"feedback_text": "x"},
    {"rating": 3, "feedback_text": "x" * 2001},
])
def test_validation_rejects_bad_input(env, payload):
    client, _, alice, _ = env
    assert client.post("/feedback/submit", json=payload, headers=alice).status_code == 422


def test_feedback_is_persisted_in_database(env):
    client, Session, alice, _ = env
    client.post("/feedback/submit", json={"rating": 2, "feedback_text": "stored"}, headers=alice)
    s = Session()
    rows = s.query(UserFeedback).all()
    assert len(rows) == 1 and rows[0].feedback_text == "stored" and rows[0].username == "Alice"
    s.close()


def test_list_is_public_newest_first_and_hides_email(env):
    client, _, alice, bob = env
    for i, h in enumerate([alice, bob, alice]):
        client.post("/feedback/submit", json={"rating": 3, "feedback_text": f"msg {i}"}, headers=h)
    r = client.get("/feedback")  # no auth header
    assert r.status_code == 200
    data = r.json()
    assert [i["feedback_text"] for i in data["items"]] == ["msg 2", "msg 1", "msg 0"]
    assert data["total"] == 3 and data["has_more"] is False
    assert all("email" not in i and "feedback_email" not in i for i in data["items"])
    assert all(i["is_owner"] is False for i in data["items"])  # anonymous caller owns nothing


def test_list_pagination(env):
    client, _, alice, _ = env
    for i in range(5):
        client.post("/feedback/submit", json={"rating": 3, "feedback_text": f"m{i}"}, headers=alice)
    page1 = client.get("/feedback?limit=2&offset=0").json()
    page2 = client.get("/feedback?limit=2&offset=2").json()
    assert [i["feedback_text"] for i in page1["items"]] == ["m4", "m3"] and page1["has_more"] is True
    assert [i["feedback_text"] for i in page2["items"]] == ["m2", "m1"]
    assert client.get("/feedback?limit=1000").status_code == 422


def test_is_owner_flag_follows_the_caller(env):
    client, _, alice, bob = env
    client.post("/feedback/submit", json={"rating": 5, "feedback_text": "alice's"}, headers=alice)
    assert client.get("/feedback", headers=alice).json()["items"][0]["is_owner"] is True
    assert client.get("/feedback", headers=bob).json()["items"][0]["is_owner"] is False


def test_stats_empty(env):
    client, *_ = env
    assert client.get("/feedback/stats").json() == {
        "average_rating": 0.0, "total_feedback": 0, "distribution": {"1": 0, "2": 0, "3": 0, "4": 0, "5": 0},
    }


def test_stats_update_with_every_change(env):
    client, _, alice, bob = env
    client.post("/feedback/submit", json={"rating": 5, "feedback_text": "a"}, headers=alice)
    client.post("/feedback/submit", json={"rating": 5, "feedback_text": "b"}, headers=bob)
    last = client.post("/feedback/submit", json={"rating": 2, "feedback_text": "c"}, headers=bob).json()
    s = client.get("/feedback/stats").json()
    assert s["total_feedback"] == 3
    assert s["average_rating"] == 4.0
    assert s["distribution"] == {"1": 0, "2": 1, "3": 0, "4": 0, "5": 2}

    client.put(f"/feedback/{last['id']}", json={"rating": 1, "feedback_text": "c2"}, headers=bob)
    s = client.get("/feedback/stats").json()
    assert s["distribution"]["1"] == 1 and s["distribution"]["2"] == 0 and s["average_rating"] == 3.67

    client.delete(f"/feedback/{last['id']}", headers=bob)
    s = client.get("/feedback/stats").json()
    assert s["total_feedback"] == 2 and s["average_rating"] == 5.0


# ── Security: edit / delete ───────────────────────────────────────────────────

def _make(client, headers, text="mine", rating=4):
    return client.post("/feedback/submit", json={"rating": rating, "feedback_text": text}, headers=headers).json()["id"]


def test_owner_can_edit_and_edit_is_timestamped(env):
    client, _, alice, _ = env
    fid = _make(client, alice)
    r = client.put(f"/feedback/{fid}", json={"rating": 1, "feedback_text": "changed"}, headers=alice)
    assert r.status_code == 200
    assert r.json()["feedback_text"] == "changed" and r.json()["rating"] == 1
    assert r.json()["updated_at"] is not None


def test_other_user_cannot_edit(env):
    client, _, alice, bob = env
    fid = _make(client, alice)
    r = client.put(f"/feedback/{fid}", json={"rating": 1, "feedback_text": "hijack"}, headers=bob)
    assert r.status_code == 403
    assert client.get("/feedback").json()["items"][0]["feedback_text"] == "mine"


def test_anonymous_cannot_edit_or_delete(env):
    client, _, alice, _ = env
    fid = _make(client, alice)
    assert client.put(f"/feedback/{fid}", json={"rating": 1, "feedback_text": "x"}).status_code == 401
    assert client.delete(f"/feedback/{fid}").status_code == 401
    assert client.get("/feedback/stats").json()["total_feedback"] == 1


def test_other_user_cannot_delete(env):
    client, _, alice, bob = env
    fid = _make(client, alice)
    assert client.delete(f"/feedback/{fid}", headers=bob).status_code == 403
    assert client.get("/feedback/stats").json()["total_feedback"] == 1


def test_owner_can_delete(env):
    client, _, alice, _ = env
    fid = _make(client, alice)
    assert client.delete(f"/feedback/{fid}", headers=alice).status_code == 204
    assert client.get("/feedback").json()["total"] == 0


def test_guest_review_cannot_be_edited_or_deleted_by_users(env):
    client, _, alice, _ = env
    gid = client.post("/feedback/submit", json={"rating": 3, "feedback_text": "g", "username": "G"}).json()["id"]
    assert client.put(f"/feedback/{gid}", json={"rating": 1, "feedback_text": "x"}, headers=alice).status_code == 403
    assert client.delete(f"/feedback/{gid}", headers=alice).status_code == 403


def test_admin_key_can_delete_but_wrong_key_cannot(env):
    client, _, alice, bob = env
    fid = _make(client, alice)
    assert client.delete(f"/feedback/{fid}", headers={**bob, "X-Admin-Key": "wrong"}).status_code == 403
    assert client.delete(f"/feedback/{fid}", headers={"X-Admin-Key": ADMIN_SECRET}).status_code == 204


def test_missing_feedback_is_404(env):
    client, _, alice, _ = env
    assert client.put("/feedback/9999", json={"rating": 1, "feedback_text": "x"}, headers=alice).status_code == 404
    assert client.delete("/feedback/9999", headers=alice).status_code == 404


def test_legacy_rows_without_username_still_display(env):
    """Rows saved before the username column existed fall back to the profile name / email."""
    client, Session, _, _ = env
    s = Session()
    alice_id = s.query(Profile).filter(Profile.username == "Alice").one().profile_id
    s.add(UserFeedback(user_id=str(alice_id), rating=4, feedback_text="old row"))
    s.add(UserFeedback(user_id=None, feedback_email="visitor@example.com", rating=3, feedback_text="old guest"))
    s.add(UserFeedback(user_id=None, rating=3, feedback_text="old anon"))
    s.commit()
    s.close()
    names = {i["feedback_text"]: i["username"] for i in client.get("/feedback").json()["items"]}
    assert names == {"old row": "Alice", "old guest": "visitor", "old anon": "Anonymous"}


def test_naive_datetimes_are_serialised_as_utc(env):
    client, _, alice, _ = env
    _make(client, alice)
    created = client.get("/feedback").json()["items"][0]["created_at"]
    assert created.endswith("Z") or created.endswith("+00:00")
