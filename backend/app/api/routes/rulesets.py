from fastapi import APIRouter, Depends, HTTPException

from sqlalchemy.orm import Session

from app.api.deps import db_dep
from app.data.builtin_rulesets import get_builtin_ruleset, list_builtin_rulesets
from app.db import models
from app.schemas.ruleset import BuiltinRulesetOut, CustomRulesetCreate, CustomRulesetOut

router = APIRouter(prefix="/rulesets", tags=["rulesets"])


@router.get("", response_model=list[CustomRulesetOut])
def list_rulesets(db: Session = Depends(db_dep)):
    """Return all user-created custom rulesets ordered by newest first."""
    return (
        db.query(models.CustomRuleset)
        .order_by(models.CustomRuleset.id.desc())
        .all()
    )


@router.get("/builtin", response_model=list[BuiltinRulesetOut])
def list_builtin():
    """Return backend-managed built-in ruleset definitions."""
    return list_builtin_rulesets()


@router.get("/builtin/{ruleset_id}", response_model=BuiltinRulesetOut)
def get_builtin(ruleset_id: str):
    """Return one built-in ruleset definition by stable ruleset ID."""
    ruleset = get_builtin_ruleset(ruleset_id)
    if not ruleset:
        raise HTTPException(status_code=404, detail="Built-in ruleset not found")
    return ruleset


@router.post("", response_model=CustomRulesetOut, status_code=201)
def create_ruleset(body: CustomRulesetCreate, db: Session = Depends(db_dep)):
    """Create a new custom ruleset."""
    row = models.CustomRuleset(
        name=body.name,
        description=body.description,
        tags=body.tags,
        checks=[c.model_dump() for c in body.checks],
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return row


@router.put("/{ruleset_id}", response_model=CustomRulesetOut)
def update_ruleset(
    ruleset_id: int, body: CustomRulesetCreate, db: Session = Depends(db_dep)
):
    """Replace an existing custom ruleset."""
    row = db.get(models.CustomRuleset, ruleset_id)
    if not row:
        raise HTTPException(status_code=404, detail="Ruleset not found")
    row.name = body.name
    row.description = body.description
    row.tags = body.tags
    row.checks = [c.model_dump() for c in body.checks]
    db.commit()
    db.refresh(row)
    return row


@router.delete("/{ruleset_id}", status_code=204)
def delete_ruleset(ruleset_id: int, db: Session = Depends(db_dep)):
    """Delete a custom ruleset."""
    row = db.get(models.CustomRuleset, ruleset_id)
    if not row:
        raise HTTPException(status_code=404, detail="Ruleset not found")
    db.delete(row)
    db.commit()
