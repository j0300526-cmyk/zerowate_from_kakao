"""The UI stores one DayMission per day, including each weekly occurrence."""
from datetime import date, timedelta
from collections import defaultdict

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from auth import get_current_user
from database import get_db
from models import DayMission, User

router = APIRouter(prefix="/routines", tags=["개인 루틴"])


class Item(BaseModel):
    missionId: int = Field(gt=0)
    submission: str = Field(min_length=1, max_length=200)


class AddRequest(BaseModel):
    start: date
    items: list[Item] = Field(min_length=1, max_length=3)


class LegacyItem(Item):
    date: date
    completed: bool = False


def rows(db, user):
    return db.query(DayMission).filter_by(user_id=user.id)


@router.get("")
def history(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    result = defaultdict(list)
    for row in rows(db, user).order_by(DayMission.date, DayMission.id):
        result[row.date.isoformat()].append({
            "dayMissionId": row.id, "missionId": row.mission_id,
            "submission": row.sub_mission, "completed": row.completed,
        })
    return result


def insert(db, user, items, *, importing=False):
    existing = defaultdict(set)
    for day, label in rows(db, user).with_entities(DayMission.date, DayMission.sub_mission):
        existing[day].add(label)
    added = 0
    for item in items:
        label = item.submission.strip()
        if not label:
            raise HTTPException(422, "미션 이름이 비어 있어요.")
        names = existing[item.date]
        if label in names:
            if importing:
                continue
            raise HTTPException(409, "이미 추가된 루틴이 있어요.")
        if len(names) >= 3:
            raise HTTPException(409, "하루 최대 3개까지 추가할 수 있어요.")
        db.add(DayMission(user_id=user.id, date=item.date, mission_id=item.missionId,
                          sub_mission=label, completed=item.completed))
        names.add(label)
        added += 1
    if added:
        db.commit()
    return history(user, db)


@router.post("")
def add_routines(body: AddRequest, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return insert(db, user, (
        LegacyItem(date=body.start + timedelta(days=offset), **item.model_dump())
        for offset in range(7 - body.start.weekday()) for item in body.items
    ))


@router.post("/import")
def import_routines(items: list[LegacyItem], user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    if len(items) > 5000:
        raise HTTPException(413, "기록이 너무 많아요.")
    return insert(db, user, items, importing=True)


@router.delete("/{mission_id}")
def remove_week(mission_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    target = rows(db, user).filter_by(id=mission_id).first()
    if target is None:
        raise HTTPException(404, "미션을 찾을 수 없어요.")
    monday = target.date - timedelta(days=target.date.weekday())
    rows(db, user).filter_by(mission_id=target.mission_id, sub_mission=target.sub_mission).filter(
        DayMission.date.between(monday, monday + timedelta(days=6))
    ).delete(synchronize_session=False)
    db.commit()
    return history(user, db)
