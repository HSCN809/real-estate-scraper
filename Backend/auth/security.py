"""Şifre hashleme ve JWT token yönetimi"""

import hashlib
import os
from datetime import datetime, timedelta, timezone
from threading import Lock
from time import monotonic
from typing import Any
from uuid import uuid4

import jwt
from jwt import InvalidTokenError
from pwdlib import PasswordHash
from pwdlib.hashers.argon2 import Argon2Hasher
from pwdlib.hashers.bcrypt import BcryptHasher

# Şifre hashleme konfigürasyonu
pwd_context = PasswordHash((Argon2Hasher(), BcryptHasher()))

_INSECURE_SECRETS = {
    "",
    "your-secret-key-change-in-production",
    "your-secret-key-change-in-production-abc123xyz789",
    "replace-with-at-least-32-random-characters",
    "CHANGE_THIS_TO_A_RANDOM_SECRET_KEY",
}
ALLOWED_JWT_ALGORITHMS = frozenset({"HS256", "HS384", "HS512"})
ALGORITHM = os.getenv("JWT_ALGORITHM", "HS256")
ACCESS_TOKEN_EXPIRE_MINUTES = int(os.getenv("ACCESS_TOKEN_EXPIRE_MINUTES", "30"))
REFRESH_TOKEN_EXPIRE_DAYS = int(os.getenv("REFRESH_TOKEN_EXPIRE_DAYS", "7"))

_REVOKED_JTI_PREFIX = "revoked_jti:"
_REVOKED_FALLBACK_MAX = 4096
_revoked_jti_fallback: dict[str, float] = {}
_revoked_lock = Lock()


def _jwt_secret() -> str:
    key = os.getenv("JWT_SECRET_KEY", "").strip()
    if key in _INSECURE_SECRETS or len(key) < 32:
        raise RuntimeError(
            "JWT_SECRET_KEY must be a non-placeholder value of at least 32 characters"
        )
    return key


def _jwt_algorithm() -> str:
    alg = os.getenv("JWT_ALGORITHM", ALGORITHM).strip().upper()
    if alg not in ALLOWED_JWT_ALGORITHMS:
        raise RuntimeError(
            f"JWT_ALGORITHM must be one of {sorted(ALLOWED_JWT_ALGORITHMS)}"
        )
    return alg


def validate_jwt_config() -> None:
    """Startup validation for JWT secret and algorithm allowlist."""
    _jwt_secret()
    _jwt_algorithm()


def password_stamp(hashed_password: str) -> str:
    return hashlib.sha256(hashed_password.encode()).hexdigest()[:16]


def verify_password(plain_password: str, hashed_password: str) -> bool:
    """Şifreyi hash'iyle doğrula"""
    return pwd_context.verify(plain_password, hashed_password)


def get_password_hash(password: str) -> str:
    """Argon2id ile şifre hash'i oluştur"""
    return pwd_context.hash(password)


def create_access_token(
    data: dict[str, Any], expires_delta: timedelta | None = None
) -> str:
    """Kısa ömürlü JWT erişim token'ı oluştur"""
    to_encode = data.copy()
    if "sub" in to_encode:
        to_encode["sub"] = str(to_encode["sub"])
    expire = datetime.now(timezone.utc) + (
        expires_delta or timedelta(minutes=ACCESS_TOKEN_EXPIRE_MINUTES)
    )
    to_encode.update({"exp": expire, "type": "access", "jti": uuid4().hex})
    return jwt.encode(to_encode, _jwt_secret(), algorithm=_jwt_algorithm())


def create_refresh_token(
    data: dict[str, Any], expires_delta: timedelta | None = None
) -> str:
    """JWT yenileme token'ı oluştur"""
    to_encode = data.copy()
    if "sub" in to_encode:
        to_encode["sub"] = str(to_encode["sub"])
    expire = datetime.now(timezone.utc) + (
        expires_delta or timedelta(days=REFRESH_TOKEN_EXPIRE_DAYS)
    )
    to_encode.update({"exp": expire, "type": "refresh", "jti": uuid4().hex})
    return jwt.encode(to_encode, _jwt_secret(), algorithm=_jwt_algorithm())


def decode_token(token: str) -> dict[str, Any] | None:
    """JWT token'ı çöz ve doğrula"""
    try:
        return jwt.decode(token, _jwt_secret(), algorithms=[_jwt_algorithm()])
    except (InvalidTokenError, RuntimeError):
        return None


def _prune_fallback_locked(now: float) -> None:
    expired = [k for k, exp in _revoked_jti_fallback.items() if exp <= now]
    for k in expired:
        del _revoked_jti_fallback[k]
    while len(_revoked_jti_fallback) >= _REVOKED_FALLBACK_MAX:
        oldest_key = next(iter(_revoked_jti_fallback))
        del _revoked_jti_fallback[oldest_key]


def revoke_jti(jti: str, ttl_seconds: int) -> None:
    """JTI değerini kalan ömrü boyunca iptal listesine ekle."""
    if not jti or ttl_seconds <= 0:
        return
    with _revoked_lock:
        now = monotonic()
        _prune_fallback_locked(now)
        _revoked_jti_fallback[jti] = now + ttl_seconds
    try:
        from core.task_status import get_redis_client

        get_redis_client().setex(f"{_REVOKED_JTI_PREFIX}{jti}", ttl_seconds, "1")
    except Exception:
        pass


def revoke_token(token: str | None) -> None:
    """Verilen JWT'nin jti değerini kalan exp süresince iptal et."""
    if not token:
        return
    payload = decode_token(token)
    if not payload:
        return
    jti = payload.get("jti")
    exp = payload.get("exp")
    if not jti or not isinstance(exp, (int, float)):
        return
    ttl = int(exp - datetime.now(timezone.utc).timestamp())
    if ttl > 0:
        revoke_jti(str(jti), ttl)


def is_jti_revoked(jti: str) -> bool:
    """JTI iptal edilmiş mi kontrol et."""
    if not jti:
        return False
    now = monotonic()
    with _revoked_lock:
        exp = _revoked_jti_fallback.get(jti)
        if exp is not None:
            if exp > now:
                return True
            del _revoked_jti_fallback[jti]
    try:
        from core.task_status import get_redis_client

        return bool(get_redis_client().exists(f"{_REVOKED_JTI_PREFIX}{jti}"))
    except Exception:
        return False
