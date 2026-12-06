from datetime import timedelta
import re
import secrets

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.database import get_db
from app.models import OtpChallenge, Restaurant, Student
from app.schemas import (
    PartnerLoginIn,
    PartnerSessionOut,
    StudentOtpRequestIn,
    StudentOtpRequestOut,
    StudentOtpVerifyIn,
    StudentOut,
)
from app.services.auth_service import create_jwt, hash_secret, verify_jwt, verify_secret
from app.services.email_service import send_otp_email
from app.utils.time import ensure_utc, utc_now

router = APIRouter()

STUDENT_COOKIE = "rescuebite_student_token"
PARTNER_COOKIE = "rescuebite_partner_token"
_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def _set_auth_cookie(response: Response, name: str, token: str) -> None:
    response.set_cookie(
        key=name,
        value=token,
        httponly=True,
        samesite="lax",
        secure=settings.environment != "development",
        max_age=settings.jwt_expire_hours * 3600,
        path="/",
    )


async def get_current_student(
    request: Request,
    db: AsyncSession = Depends(get_db),
) -> Student:
    token = request.cookies.get(STUDENT_COOKIE)
    claims = verify_jwt(token or "")
    if not claims or claims.get("role") != "student":
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Student authentication required",
        )
    student_id = claims.get("sub")
    if not isinstance(student_id, int):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid session")
    student = await db.get(Student, student_id)
    if not student:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Student account not found")
    return student


async def get_current_partner(
    request: Request,
    db: AsyncSession = Depends(get_db),
) -> Restaurant:
    token = request.cookies.get(PARTNER_COOKIE)
    claims = verify_jwt(token or "")
    if not claims or claims.get("role") != "partner":
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Partner authentication required",
        )
    restaurant_id = claims.get("restaurant_id")
    if not isinstance(restaurant_id, int):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid partner session")
    restaurant = await db.get(Restaurant, restaurant_id)
    if not restaurant:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Restaurant not found")
    return restaurant


@router.post("/student/request-otp", response_model=StudentOtpRequestOut)
async def request_student_otp(
    payload: StudentOtpRequestIn,
    db: AsyncSession = Depends(get_db),
) -> StudentOtpRequestOut:
    clean_email = payload.email.strip().lower()
    if not _EMAIL_RE.match(clean_email):
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Invalid email address")

    now = utc_now()
    cutoff = now - timedelta(minutes=10)
    recent_count = len(
        (
            await db.execute(
                select(OtpChallenge.id).where(
                    OtpChallenge.email == clean_email,
                    OtpChallenge.created_at >= cutoff,
                )
            )
        )
        .scalars()
        .all()
    )
    if recent_count >= 5:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many OTP requests. Wait a few minutes before retrying.",
        )

    code = f"{secrets.randbelow(900000) + 100000}"
    challenge = OtpChallenge(
        email=clean_email,
        code_hash=hash_secret(code),
        expires_at=now + timedelta(minutes=10),
        attempts=0,
        created_at=now,
    )
    db.add(challenge)
    await db.commit()

    await send_otp_email(clean_email, code)
    return StudentOtpRequestOut(
        sent=True,
        expires_in_seconds=600,
        dev_otp=code if settings.environment == "development" else None,
    )


@router.post("/student/verify-otp", response_model=StudentOut)
async def verify_student_otp(
    payload: StudentOtpVerifyIn,
    response: Response,
    db: AsyncSession = Depends(get_db),
) -> StudentOut:
    clean_email = payload.email.strip().lower()
    if not _EMAIL_RE.match(clean_email):
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Invalid email address")

    now = utc_now()
    challenge = (
        await db.execute(
            select(OtpChallenge)
            .where(
                OtpChallenge.email == clean_email,
                OtpChallenge.consumed_at.is_(None),
            )
            .order_by(OtpChallenge.created_at.desc())
            .limit(1)
        )
    ).scalar_one_or_none()

    if not challenge or ensure_utc(challenge.expires_at) <= now:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="OTP expired or missing")

    if challenge.attempts >= 5:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many invalid OTP attempts. Request a new code.",
        )

    if not verify_secret(payload.code.strip(), challenge.code_hash):
        challenge.attempts += 1
        await db.commit()
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid OTP code")

    challenge.consumed_at = now

    student = (
        await db.execute(
            select(Student).where(func.lower(Student.email) == clean_email).limit(1)
        )
    ).scalar_one_or_none()

    if student:
        student.name = payload.name.strip()
        student.department = payload.department.strip()
        student.is_vegetarian = payload.is_vegetarian
        student.email_verified = True
    else:
        student = Student(
            name=payload.name.strip(),
            email=clean_email,
            email_verified=True,
            college_id=1,
            department=payload.department.strip(),
            notification_pref=True,
            is_vegetarian=payload.is_vegetarian,
            max_budget=150,
        )
        db.add(student)

    await db.commit()
    await db.refresh(student)

    token = create_jwt({"sub": student.id, "role": "student"})
    _set_auth_cookie(response, STUDENT_COOKIE, token)
    return StudentOut.model_validate(student)


@router.get("/student/me", response_model=StudentOut)
async def get_student_me(student: Student = Depends(get_current_student)) -> StudentOut:
    return StudentOut.model_validate(student)


@router.post("/partner/login", response_model=PartnerSessionOut)
async def partner_login(
    payload: PartnerLoginIn,
    response: Response,
    db: AsyncSession = Depends(get_db),
) -> PartnerSessionOut:
    restaurant = await db.get(Restaurant, payload.restaurant_id)
    if not restaurant or not verify_secret(payload.passcode.strip(), restaurant.partner_passcode_hash):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid restaurant outlet or passcode",
        )

    token = create_jwt({"sub": restaurant.id, "restaurant_id": restaurant.id, "role": "partner"})
    _set_auth_cookie(response, PARTNER_COOKIE, token)
    return PartnerSessionOut(restaurant_id=restaurant.id, restaurant_name=restaurant.name)


@router.get("/partner/me", response_model=PartnerSessionOut)
async def get_partner_me(partner: Restaurant = Depends(get_current_partner)) -> PartnerSessionOut:
    return PartnerSessionOut(restaurant_id=partner.id, restaurant_name=partner.name)


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
async def logout(response: Response) -> None:
    response.delete_cookie(key=STUDENT_COOKIE, path="/")
    response.delete_cookie(key=PARTNER_COOKIE, path="/")
