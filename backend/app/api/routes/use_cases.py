from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session

from app.api.deps import db_dep
from app.db import models
from app.schemas.use_case import UseCaseCreate, UseCaseOut, UseCaseUpdate

router = APIRouter(prefix="/use-cases", tags=["use-cases"])


def _default_step(kind: str) -> str:
    return "define_assignments" if kind == "teaching" else "upload_data"


@router.get("", response_model=list[UseCaseOut])
def list_use_cases(
    kind: Literal["teaching", "research"] | None = Query(default=None),
    db: Session = Depends(db_dep),
):
    query = db.query(models.UseCase)
    if kind:
        query = query.filter(models.UseCase.kind == kind)
    return query.order_by(models.UseCase.created_at.desc()).all()


@router.post("", response_model=UseCaseOut)
def create_use_case(payload: UseCaseCreate, db: Session = Depends(db_dep)):
    use_case = models.UseCase(
        kind=payload.kind,
        name=payload.name,
        semester=payload.semester,
        assignment_numbers=payload.assignment_numbers,
        current_step=_default_step(payload.kind),
    )
    db.add(use_case)
    db.commit()
    db.refresh(use_case)
    return use_case


@router.get("/{use_case_id}", response_model=UseCaseOut)
def get_use_case(use_case_id: int, db: Session = Depends(db_dep)):
    use_case = db.query(models.UseCase).filter(models.UseCase.id == use_case_id).first()
    if not use_case:
        raise HTTPException(status_code=404, detail="Use case not found")
    return use_case


@router.patch("/{use_case_id}", response_model=UseCaseOut)
def update_use_case(use_case_id: int, payload: UseCaseUpdate, db: Session = Depends(db_dep)):
    use_case = db.query(models.UseCase).filter(models.UseCase.id == use_case_id).first()
    if not use_case:
        raise HTTPException(status_code=404, detail="Use case not found")
    data = payload.model_dump(exclude_unset=True)
    for key, value in data.items():
        setattr(use_case, key, value)
    db.commit()
    db.refresh(use_case)
    return use_case


@router.delete("/{use_case_id}", status_code=204)
def delete_use_case(use_case_id: int, db: Session = Depends(db_dep)):
    use_case = db.query(models.UseCase).filter(models.UseCase.id == use_case_id).first()
    if not use_case:
        raise HTTPException(status_code=404, detail="Use case not found")
    db.delete(use_case)
    db.commit()
