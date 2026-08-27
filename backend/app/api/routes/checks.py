from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from app.api.deps import db_dep
from app.db import models
from app.schemas.check import CustomCheckCreate, CustomCheckOut

router = APIRouter(prefix="/checks", tags=["checks"])


def _to_out(row: models.CustomCheck) -> CustomCheckOut:
    return CustomCheckOut.from_orm_row(row)


@router.get("", response_model=list[CustomCheckOut])
def list_checks(db: Session = Depends(db_dep)):
    """Return all user-created custom checks ordered by label."""
    rows = (
        db.query(models.CustomCheck)
        .order_by(models.CustomCheck.category, models.CustomCheck.label)
        .all()
    )
    return [_to_out(r) for r in rows]


@router.post("", response_model=CustomCheckOut, status_code=201)
def create_check(body: CustomCheckCreate, db: Session = Depends(db_dep)):
    """Create a new custom check item."""
    if db.query(models.CustomCheck).filter(models.CustomCheck.key == body.key).first():
        raise HTTPException(status_code=409, detail=f"A check with key '{body.key}' already exists.")
    row = models.CustomCheck(
        key=body.key,
        label=body.label,
        description=body.description,
        category=body.category,
        auto_gradable=body.autoGradable,
        max_score=body.maxScore,
        check_type=body.checkType,
        parameter_config=body.parameterConfig,
        ids_config=body.idsConfig,
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return _to_out(row)


@router.put("/{check_id}", response_model=CustomCheckOut)
def update_check(check_id: int, body: CustomCheckCreate, db: Session = Depends(db_dep)):
    """Replace an existing custom check."""
    row = db.get(models.CustomCheck, check_id)
    if not row:
        raise HTTPException(status_code=404, detail="Check not found")
    # If key changed, ensure no collision
    if body.key != row.key:
        if db.query(models.CustomCheck).filter(models.CustomCheck.key == body.key).first():
            raise HTTPException(status_code=409, detail=f"A check with key '{body.key}' already exists.")
    row.key = body.key
    row.label = body.label
    row.description = body.description
    row.category = body.category
    row.auto_gradable = body.autoGradable
    row.max_score = body.maxScore
    row.check_type = body.checkType
    row.parameter_config = body.parameterConfig
    row.ids_config = body.idsConfig
    db.commit()
    db.refresh(row)
    return _to_out(row)


@router.delete("/{check_id}", status_code=204)
def delete_check(check_id: int, db: Session = Depends(db_dep)):
    """Delete a custom check."""
    row = db.get(models.CustomCheck, check_id)
    if not row:
        raise HTTPException(status_code=404, detail="Check not found")
    db.delete(row)
    db.commit()
