"""User registration and authentication."""
from __future__ import annotations

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.config import get_settings
from app.errors import ConflictError, DomainError
from app.models import User
from app.security import hash_password, verify_password
from app.services.portfolio_service import create_portfolio


class InvalidCredentials(DomainError):
    status_code = 401


def register(db: Session, email: str, password: str, display_name: str) -> User:
    email = email.strip().lower()
    if db.execute(select(User).where(func.lower(User.email) == email)).scalar_one_or_none():
        raise ConflictError("An account with this email already exists")
    user = User(
        email=email,
        password_hash=hash_password(password),
        display_name=display_name,
        is_admin=email in get_settings().admin_email_set,
    )
    db.add(user)
    db.flush()
    create_portfolio(db, user)
    db.commit()
    return user


def authenticate(db: Session, email: str, password: str) -> User:
    user = db.execute(select(User).where(func.lower(User.email) == email.strip().lower())).scalar_one_or_none()
    if user is None or not verify_password(password, user.password_hash):
        raise InvalidCredentials("Invalid email or password")
    # Admin status follows ADMIN_EMAILS so it can be granted after sign-up.
    should_be_admin = user.email in get_settings().admin_email_set
    if should_be_admin and not user.is_admin:
        user.is_admin = True
        db.commit()
    return user
