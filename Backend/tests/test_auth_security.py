"""JWT secret and password-stamp checks."""

import os

import pytest

os.environ.setdefault(
    "JWT_SECRET_KEY", "test-secret-key-at-least-32-characters-long"
)

from auth.security import (  # noqa: E402
    create_access_token,
    decode_token,
    password_stamp,
)


def test_rejects_placeholder_secret(monkeypatch):
    monkeypatch.setenv("JWT_SECRET_KEY", "your-secret-key-change-in-production")
    with pytest.raises(RuntimeError):
        create_access_token({"sub": "1"})


def test_password_stamp_changes_with_hash():
    old_hash = "bcrypt-old"
    new_hash = "bcrypt-new"
    token = create_access_token({"sub": "1", "pwd": password_stamp(old_hash)})
    payload = decode_token(token)
    assert payload is not None
    assert payload["pwd"] == password_stamp(old_hash)
    assert payload["pwd"] != password_stamp(new_hash)


def test_default_expiry_and_algorithm_allowlist(monkeypatch):
    monkeypatch.delenv("ACCESS_TOKEN_EXPIRE_MINUTES", raising=False)
    monkeypatch.delenv("REFRESH_TOKEN_EXPIRE_DAYS", raising=False)
    monkeypatch.delenv("JWT_ALGORITHM", raising=False)
    import importlib

    import auth.security as security

    reloaded = importlib.reload(security)
    assert reloaded.ACCESS_TOKEN_EXPIRE_MINUTES == 30
    assert reloaded.REFRESH_TOKEN_EXPIRE_DAYS == 7
    assert reloaded._jwt_algorithm() == "HS256"

    monkeypatch.setenv("JWT_ALGORITHM", "none")
    with pytest.raises(RuntimeError):
        reloaded.validate_jwt_config()

    monkeypatch.setenv("JWT_ALGORITHM", "RS256")
    with pytest.raises(RuntimeError):
        reloaded.create_access_token({"sub": "1"})


def test_get_current_user_caches_and_invalidates_on_password_change():
    from auth.dependencies import get_current_user, invalidate_user_cache
    from auth.security import get_password_hash, password_stamp
    from database.models import Base, User
    from fastapi import HTTPException
    from sqlalchemy import create_engine, event
    from sqlalchemy.orm import Session
    from sqlalchemy.pool import StaticPool
    from starlette.requests import Request

    engine = create_engine(
        "sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool
    )
    Base.metadata.create_all(engine)
    sql_count = [0]

    @event.listens_for(engine, "before_cursor_execute")
    def _count(*_args):
        sql_count[0] += 1

    old_hash = get_password_hash("OldPass123")
    new_hash = get_password_hash("NewPass123")
    with Session(engine) as db:
        user = User(
            username="cacheuser",
            email="cache@example.com",
            hashed_password=old_hash,
            is_active=True,
            is_admin=False,
        )
        db.add(user)
        db.commit()
        db.refresh(user)
        old_token = create_access_token(
            {"sub": user.id, "username": user.username, "pwd": password_stamp(old_hash)}
        )
        req = Request(
            {"type": "http", "headers": [(b"cookie", f"session_token={old_token}".encode("latin1"))]}
        )

        sql_count[0] = 0
        assert get_current_user(req, db).username == "cacheuser"
        assert get_current_user(req, db).username == "cacheuser"
        assert sql_count[0] == 1

        user.hashed_password = new_hash
        db.commit()
        invalidate_user_cache(user.id)

        with pytest.raises(HTTPException) as exc:
            get_current_user(req, db)
        assert exc.value.status_code == 401

    engine.dispose()


def test_password_hash_argon2_and_legacy_bcrypt_verification():
    from pwdlib.hashers.bcrypt import BcryptHasher

    from auth.security import get_password_hash, verify_password

    argon_hash = get_password_hash("StrongPass123!")
    assert argon_hash.startswith("$argon2id$")
    assert verify_password("StrongPass123!", argon_hash) is True
    assert verify_password("WrongPass", argon_hash) is False

    legacy_hash = BcryptHasher().hash("LegacyPass123!")
    assert legacy_hash.startswith("$2b$")
    assert verify_password("LegacyPass123!", legacy_hash) is True
    assert verify_password("WrongPass", legacy_hash) is False


def test_refresh_rotation_logout_revocation_and_csrf(monkeypatch):
    from fastapi.testclient import TestClient
    from sqlalchemy import create_engine
    from sqlalchemy.orm import Session
    from sqlalchemy.pool import StaticPool

    import main
    from auth import router as auth_router
    from database.connection import get_db
    from database.models import Base

    monkeypatch.setenv("JWT_SECRET_KEY", "test-secret-key-at-least-32-characters-long")
    monkeypatch.setenv("JWT_ALGORITHM", "HS256")
    monkeypatch.setattr(auth_router, "_enforce_rate_limit", lambda *_args, **_kwargs: None)

    engine = create_engine(
        "sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool
    )
    Base.metadata.create_all(engine)

    def get_test_db():
        with Session(engine) as db:
            yield db

    main.app.dependency_overrides[get_db] = get_test_db
    try:
        with TestClient(main.app) as client:
            reg = client.post(
                "/api/v1/auth/register",
                json={
                    "username": "authtester",
                    "email": "authtester@example.com",
                    "password": "StrongPassword123",
                },
            )
            assert reg.status_code == 201
            set_cookie_headers = reg.headers.get_list("set-cookie")
            assert any("samesite=lax" in header.lower() for header in set_cookie_headers)
            assert "session_token" in client.cookies
            assert "refresh_token" in client.cookies
            assert "csrf_token" in client.cookies

            old_access = client.cookies.get("session_token")
            old_refresh = client.cookies.get("refresh_token")
            csrf = client.cookies.get("csrf_token")

            # CSRF header olmadan cookie'li mutasyon 403 donmeli
            no_csrf = client.post("/api/v1/auth/refresh")
            assert no_csrf.status_code == 403

            # Yanlis CSRF header ile 403 donmeli
            bad_csrf = client.post(
                "/api/v1/auth/refresh",
                headers={"X-CSRF-Token": "wrong-token"},
            )
            assert bad_csrf.status_code == 403

            # Gecerli CSRF ile refresh ve rotasyon
            refreshed = client.post(
                "/api/v1/auth/refresh",
                headers={"X-CSRF-Token": csrf},
            )
            assert refreshed.status_code == 200
            new_csrf = client.cookies.get("csrf_token")
            assert new_csrf

            # Eski refresh token tekrar kullanilamamali
            client.cookies.set("refresh_token", old_refresh, path="/api/v1/auth")
            replay = client.post(
                "/api/v1/auth/refresh",
                headers={"X-CSRF-Token": new_csrf},
            )
            assert replay.status_code == 401

            # Logout mevcut access token'i revoke etmeli
            logout_res = client.post(
                "/api/v1/auth/logout",
                headers={"X-CSRF-Token": new_csrf},
            )
            assert logout_res.status_code == 200

            client.cookies.set("session_token", old_access)
            me_after_logout = client.get("/api/v1/auth/me")
            assert me_after_logout.status_code == 401
    finally:
        main.app.dependency_overrides.clear()
        engine.dispose()
