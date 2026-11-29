"""Kimlik doğrulama API endpoint'leri"""

import logging
import os
import secrets
from datetime import datetime

from core.task_status import get_redis_client
from database.connection import get_db
from database.models import User
from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from sqlalchemy import or_
from sqlalchemy.orm import Session

from .dependencies import get_current_user, invalidate_user_cache
from .schemas import (
    ChangePasswordRequest,
    UpdateProfileRequest,
    UserCreate,
    UserLogin,
    UserResponse,
)
from .security import (
    ACCESS_TOKEN_EXPIRE_MINUTES,
    REFRESH_TOKEN_EXPIRE_DAYS,
    create_access_token,
    create_refresh_token,
    decode_token,
    get_password_hash,
    is_jti_revoked,
    password_stamp,
    revoke_token,
    verify_password,
)

router = APIRouter(prefix="/auth", tags=["Authentication"])
logger = logging.getLogger(__name__)

LOGIN_RATE_LIMIT = (10, 300)  # (deneme, saniye) IP + kullanıcı adı başına
REGISTER_RATE_LIMIT = (10, 3600)  # (deneme, saniye) IP başına

COOKIE_NAME = "session_token"
REFRESH_COOKIE_NAME = "refresh_token"
CSRF_COOKIE_NAME = "csrf_token"
ACCESS_COOKIE_MAX_AGE = ACCESS_TOKEN_EXPIRE_MINUTES * 60
REFRESH_COOKIE_MAX_AGE = REFRESH_TOKEN_EXPIRE_DAYS * 24 * 60 * 60
IS_PRODUCTION = os.getenv("ENVIRONMENT", "development") == "production"
COOKIE_SAMESITE = os.getenv("COOKIE_SAMESITE", "lax").lower()


def _set_csrf_cookie(response: Response) -> str:
    """JS tarafından okunabilen double-submit CSRF cookie'sini ayarla."""
    token = secrets.token_urlsafe(32)
    response.set_cookie(
        key=CSRF_COOKIE_NAME,
        value=token,
        httponly=False,
        secure=IS_PRODUCTION,
        samesite=COOKIE_SAMESITE,  # type: ignore[arg-type]
        max_age=REFRESH_COOKIE_MAX_AGE,
        path="/",
    )
    return token


def _set_auth_cookies(response: Response, user: User) -> None:
    """Access, refresh ve CSRF cookie'lerini birlikte ayarla."""
    token_data = {
        "sub": user.id,
        "username": user.username,
        "pwd": password_stamp(user.hashed_password),
    }
    access_token = create_access_token(token_data)
    refresh_token = create_refresh_token(token_data)
    response.set_cookie(
        key=COOKIE_NAME,
        value=access_token,
        httponly=True,
        secure=IS_PRODUCTION,
        samesite=COOKIE_SAMESITE,  # type: ignore[arg-type]
        max_age=ACCESS_COOKIE_MAX_AGE,
        path="/",
    )
    response.set_cookie(
        key=REFRESH_COOKIE_NAME,
        value=refresh_token,
        httponly=True,
        secure=IS_PRODUCTION,
        samesite=COOKIE_SAMESITE,  # type: ignore[arg-type]
        max_age=REFRESH_COOKIE_MAX_AGE,
        path="/api/v1/auth",
    )
    _set_csrf_cookie(response)


def _clear_auth_cookies(response: Response) -> None:
    """Tüm auth ve CSRF cookie'lerini temizle."""
    response.delete_cookie(
        key=COOKIE_NAME,
        path="/",
        secure=IS_PRODUCTION,
        samesite=COOKIE_SAMESITE,  # type: ignore[arg-type]
    )
    response.delete_cookie(
        key=REFRESH_COOKIE_NAME,
        path="/api/v1/auth",
        secure=IS_PRODUCTION,
        samesite=COOKIE_SAMESITE,  # type: ignore[arg-type]
    )
    response.delete_cookie(
        key=CSRF_COOKIE_NAME,
        path="/",
        secure=IS_PRODUCTION,
        samesite=COOKIE_SAMESITE,  # type: ignore[arg-type]
    )


def _enforce_rate_limit(key: str, limit: tuple[int, int]) -> None:
    """Sabit pencereli sayaç; limit aşılırsa 429 döndürür."""
    max_attempts, window_seconds = limit
    try:
        client = get_redis_client()
        pipe = client.pipeline()
        pipe.incr(key)
        # nx: TTL yalnızca ilk denemede kurulur, pencere her istekte uzamaz.
        pipe.expire(key, window_seconds, nx=True)
        attempts, _ = pipe.execute()
    except Exception as exc:
        # Fail-open: Redis kesintisi tüm girişleri kilitlemesin.
        logger.warning("Rate limit check skipped for %s: %s", key, exc)
        return
    if attempts > max_attempts:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Çok fazla deneme yapıldı. Lütfen daha sonra tekrar deneyin.",
            headers={"Retry-After": str(window_seconds)},
        )


def _client_ip(request: Request) -> str:
    return request.client.host if request.client else "unknown"


@router.post(
    "/register", response_model=UserResponse, status_code=status.HTTP_201_CREATED
)
def register(
    user_data: UserCreate,
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
):
    """Yeni kullanıcı kaydı"""
    _enforce_rate_limit(f"rate:register:{_client_ip(request)}", REGISTER_RATE_LIMIT)
    existing = (
        db.query(User)
        .filter(or_(User.username == user_data.username, User.email == user_data.email))
        .first()
    )

    if existing:
        if existing.username == user_data.username:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Bu kullanıcı adı zaten kullanılıyor",
            )
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Bu e-posta adresi zaten kullanılıyor",
        )

    user = User(
        username=user_data.username,
        email=user_data.email,
        hashed_password=get_password_hash(user_data.password),
        is_active=True,
        is_admin=False,
    )
    db.add(user)
    db.commit()
    db.refresh(user)

    _set_auth_cookies(response, user)
    return UserResponse.model_validate(user)


@router.post("/login", response_model=UserResponse)
def login(
    credentials: UserLogin,
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
):
    """Kullanıcı doğrulama ve cookie ile token döndür"""
    _enforce_rate_limit(
        f"rate:login:{_client_ip(request)}:{credentials.username.lower()}",
        LOGIN_RATE_LIMIT,
    )
    user = (
        db.query(User)
        .filter(
            or_(
                User.username == credentials.username,
                User.email == credentials.username,
            )
        )
        .first()
    )

    if not user or not verify_password(credentials.password, user.hashed_password):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Geçersiz kullanıcı adı veya şifre",
        )

    if not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN, detail="Hesap devre dışı"
        )

    user.last_login = datetime.utcnow()
    db.commit()

    _set_auth_cookies(response, user)
    return UserResponse.model_validate(user)


@router.post("/refresh", response_model=UserResponse)
def refresh_session(
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
):
    """Refresh cookie ile yeni access/refresh token çifti üret."""
    raw_refresh = request.cookies.get(REFRESH_COOKIE_NAME)
    if not raw_refresh:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Yenileme token'ı bulunamadı",
        )

    payload = decode_token(raw_refresh)
    if payload is None or payload.get("type") != "refresh":
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Geçersiz yenileme token'ı",
        )

    jti = payload.get("jti")
    if jti and is_jti_revoked(str(jti)):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Yenileme token'ı iptal edilmiş",
        )

    try:
        user_id = int(payload.get("sub", ""))
    except (TypeError, ValueError):
        user_id = None
    if user_id is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Geçersiz yenileme token'ı",
        )

    user = db.query(User).filter(User.id == user_id).first()
    if user is None or payload.get("pwd") != password_stamp(user.hashed_password):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Geçersiz kimlik bilgileri",
        )
    if not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN, detail="Hesap devre dışı"
        )

    # Eski refresh ve varsa mevcut access token'ı iptal et (rotasyon)
    revoke_token(raw_refresh)
    revoke_token(request.cookies.get(COOKIE_NAME))
    _set_auth_cookies(response, user)
    return UserResponse.model_validate(user)


@router.get("/me", response_model=UserResponse)
def get_current_user_info(
    request: Request,
    response: Response,
    current_user: User = Depends(get_current_user),
):
    """Mevcut kullanıcı bilgisini getir"""
    if not request.cookies.get(CSRF_COOKIE_NAME):
        _set_csrf_cookie(response)
    return UserResponse.model_validate(current_user)


def _attached_user(db: Session, current_user: User) -> User:
    user = db.query(User).filter(User.id == current_user.id).first()
    if user is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Geçersiz kimlik bilgileri",
        )
    return user


@router.put("/me", response_model=UserResponse)
def update_profile(
    update_data: UpdateProfileRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Kullanıcı profilini güncelle"""
    user = _attached_user(db, current_user)
    if update_data.username and update_data.username != user.username:
        existing = (
            db.query(User)
            .filter(User.username == update_data.username, User.id != user.id)
            .first()
        )
        if existing:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Bu kullanıcı adı zaten kullanılıyor",
            )
        user.username = update_data.username

    if update_data.email and update_data.email != user.email:
        existing = (
            db.query(User)
            .filter(User.email == update_data.email, User.id != user.id)
            .first()
        )
        if existing:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Bu e-posta adresi zaten kullanılıyor",
            )
        user.email = update_data.email

    db.commit()
    db.refresh(user)
    invalidate_user_cache(user.id)

    return UserResponse.model_validate(user)


@router.post("/change-password")
def change_password(
    password_data: ChangePasswordRequest,
    request: Request,
    response: Response,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Kullanıcı şifresini değiştir"""
    user = _attached_user(db, current_user)
    if not verify_password(
        password_data.current_password, user.hashed_password
    ):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail="Mevcut şifre yanlış"
        )

    revoke_token(request.cookies.get(COOKIE_NAME))
    revoke_token(request.cookies.get(REFRESH_COOKIE_NAME))

    user.hashed_password = get_password_hash(password_data.new_password)
    db.commit()
    invalidate_user_cache(user.id)
    _set_auth_cookies(response, user)

    return {"message": "Şifre başarıyla değiştirildi"}


@router.post("/logout")
def logout(request: Request, response: Response):
    """Token'ları iptal edip auth cookie'lerini temizleyerek çıkış yap"""
    revoke_token(request.cookies.get(COOKIE_NAME))
    revoke_token(request.cookies.get(REFRESH_COOKIE_NAME))
    _clear_auth_cookies(response)
    return {"message": "Oturum kapatıldı"}
