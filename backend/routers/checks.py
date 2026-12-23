"""Apply a burst of checkbox edits in one conditional storage write."""
from datetime import date
from typing import Literal

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from auth import get_current_user
from database import get_db
from models import DayMission, GroupMember, GroupMissionCheck, User

router = APIRouter(tags=["미션 체크"])


class Check(BaseModel):
    day: date
    id: int = Field(gt=0)
    completed: bool


class PersonalCheck(Check):
    kind: Literal["personal"]
    submission: str = Field(min_length=1, max_length=200)


class GroupCheck(Check):
    kind: Literal["group"]


class CheckBatch(BaseModel):
    changes: list[PersonalCheck | GroupCheck] = Field(min_length=1, max_length=64)


@router.patch("/checks")
def save_checks(body: CheckBatch, user: User = Depends(get_current_user),
                db: Session = Depends(get_db)):
    # Absolute states make retries idempotent. A missing/removed mission
    # should not discard the other valid edits in the same batch.
    latest = {}
    for index, change in enumerate(body.changes):
        key = (change.day, change.kind, change.id, getattr(change, "submission", None))
        latest[key] = (index, change)

    rejected = []
    changed = False
    for index, change in latest.values():
        if change.kind == "personal":
            row = db.query(DayMission).filter_by(
                user_id=user.id, date=change.day, mission_id=change.id,
                sub_mission=change.submission,
            ).first()
            if row is None:
                rejected.append(index)
                continue
        else:
            membership = dict(user_id=user.id, group_mission_id=change.id)
            if not db.query(GroupMember.id).filter_by(**membership).first():
                rejected.append(index)
                continue
            row = db.query(GroupMissionCheck).filter_by(**membership, date=change.day).first()
            if row is None:
                if not change.completed:
                    continue
                row = GroupMissionCheck(**membership, date=change.day)
                db.add(row)
        if row.completed != change.completed:
            row.completed = change.completed
            changed = True
    if changed:
        db.commit()
    return {"rejected": rejected}
