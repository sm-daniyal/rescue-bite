from fastapi import APIRouter, Depends, HTTPException, Response, status
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.database import get_db
from app.models import Student
from app.routers.auth import STUDENT_COOKIE, _set_auth_cookie
from app.schemas import StudentOut, StudentSessionIn
from app.services.auth_service import create_jwt

router = APIRouter()


@router.post("/session", response_model=StudentOut, status_code=status.HTTP_200_OK)
async def upsert_student_session(
    payload: StudentSessionIn,
    response: Response,
    db: AsyncSession = Depends(get_db),
) -> StudentOut:
    """
    Development-only quick student session helper. Disabled in production where
    /auth/student/request-otp and /auth/student/verify-otp are mandatory.
    """
    if settings.environment != "development":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Unverified name session is disabled in production; use email OTP.",
        )

    clean_name = payload.name.strip()
    stmt = select(Student).where(func.lower(Student.name) == clean_name.lower())
    existing = (await db.execute(stmt)).scalars().first()

    if existing:
        existing.department = payload.department.strip()
        existing.is_vegetarian = payload.is_vegetarian
        await db.commit()
        await db.refresh(existing)
        token = create_jwt({"sub": existing.id, "role": "student"})
        _set_auth_cookie(response, STUDENT_COOKIE, token)
        return StudentOut.model_validate(existing)

    student = Student(
        name=clean_name,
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
