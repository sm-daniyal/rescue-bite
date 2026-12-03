from fastapi import APIRouter, Depends, status
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.models import Student
from app.schemas import StudentOut, StudentSessionIn

router = APIRouter()


@router.post("/session", response_model=StudentOut, status_code=status.HTTP_200_OK)
async def upsert_student_session(
    payload: StudentSessionIn,
    db: AsyncSession = Depends(get_db),
) -> StudentOut:
    """
    Creates or restores a student campus session by name so phone users
    receive a real persisted student_id without requiring complex passwords.
    """
    clean_name = payload.name.strip()
    stmt = select(Student).where(func.lower(Student.name) == clean_name.lower())
    existing = (await db.execute(stmt)).scalars().first()

    if existing:
        existing.department = payload.department.strip()
        existing.is_vegetarian = payload.is_vegetarian
        await db.commit()
        await db.refresh(existing)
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
    return StudentOut.model_validate(student)
