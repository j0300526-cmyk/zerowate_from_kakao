# FastAPI 메인 애플리케이션
from fastapi import FastAPI, Depends, Response
from datetime import date
from auth import get_current_user
from schemas import UserResponse
from database import get_db
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import text
from database import engine, Base, SessionLocal, ensure_day_mission_schema, ensure_user_profile_schema
from models import CatalogMission, GroupMember, GroupMission, User
from routers import checks, routines, auth, users, missions, day_missions, group_missions, friends, ranking, utils, personal_routine
import json
import os
from dotenv import load_dotenv

load_dotenv()

# 데이터베이스 테이블 생성 및 스키마 보정
# 인덱스 중복 에러 방지를 위해 try-except 처리
import logging
logger = logging.getLogger(__name__)

try:
    Base.metadata.create_all(bind=engine, checkfirst=True)
except Exception as e:
    # 인덱스나 테이블이 이미 존재하는 경우 무시 (특히 catalog_missions 관련)
    error_str = str(e)
    if "already exists" in error_str or "DuplicateTable" in error_str or "DuplicateIndex" in error_str:
        logger.warning(f"일부 데이터베이스 객체가 이미 존재합니다 (무시): {error_str}")
    else:
        # 다른 에러는 다시 발생시킴
        logger.error(f"테이블 생성 중 예상치 못한 에러: {e}")
        raise

ensure_day_mission_schema()
ensure_user_profile_schema()


def ensure_demo_data():
    """Create the shared guest account and starter content for fresh instances."""
    db = SessionLocal()
    try:
        # Vercel can cold-start more than one function process at once. Serialize
        # the check-and-create block so two processes cannot insert the same
        # guest account (or starter group) simultaneously.
        if engine.dialect.name == "sqlite":
            db.execute(text("BEGIN IMMEDIATE"))
        elif engine.dialect.name == "postgresql":
            db.execute(text("SELECT pg_advisory_xact_lock(2097564868)"))

        guest = db.query(User).filter(User.email == "guest@zero-waste.local").first()
        if guest is None:
            guest = User(
                email="guest@zero-waste.local",
                name="Guest",
                profile_color="bg-green-300",
                profile_avatar="sprout",
                bio="Login-free public demo",
            )
            db.add(guest)
            db.flush()

        if db.query(CatalogMission).count() == 0:
            starter_missions = [
                ("Reduce disposables", ["Use a tumbler", "Bring a reusable bag", "Skip disposable cutlery"]),
                ("Reuse and repair", ["Repair one item", "Share an unused item", "Buy second-hand"]),
                ("Recycle better", ["Remove labels", "Rinse containers", "Sort clear bottles"]),
                ("Save food", ["Plan leftovers", "Check expiration dates", "Empty the fridge first"]),
                ("Choose local", ["Buy a local product", "Visit a refill shop", "Choose minimal packaging"]),
                ("Move greener", ["Walk a short trip", "Ride a bicycle", "Unplug one unused device"]),
            ]
            db.add_all(
                CatalogMission(category=category, submissions=json.dumps(items))
                for category, items in starter_missions
            )

        if db.query(GroupMission).count() == 0:
            group = GroupMission(
                name="Zero Waste Starters",
                color="bg-green-300",
                created_by=guest.id,
            )
            db.add(group)
            db.flush()
            db.add(GroupMember(group_mission_id=group.id, user_id=guest.id))

        db.commit()
    except Exception:
        db.rollback()
        logger.exception("Failed to initialize demo data")
        raise
    finally:
        db.close()


ensure_demo_data()

app = FastAPI(
    title="Zero Waste Routine API",
    description="친환경 미션 추적 앱 API",
    version="1.0.0"
)

# CORS 설정
_default_cors_origins = [
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "http://localhost:3000",
]

env_cors_origins = os.getenv("CORS_ORIGINS")
if env_cors_origins:
    CORS_ORIGINS = [origin.strip() for origin in env_cors_origins.split(",") if origin.strip()]
else:
    CORS_ORIGINS = _default_cors_origins

app.add_middleware(
    CORSMiddleware,
    # allow_origins는 환경변수로 설정한 값을 사용합니다. 개발 중이라면
    # 'http://localhost:5173' 같은 클라이언트를 포함하도록 설정하세요.
    allow_origins=CORS_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# 라우터 등록
app.include_router(checks.router, prefix="/api")
app.include_router(routines.router, prefix="/api")
app.include_router(auth.router, prefix="/api")
app.include_router(users.router, prefix="/api")
app.include_router(missions.router, prefix="/api")
app.include_router(day_missions.router, prefix="/api")
app.include_router(personal_routine.router, prefix="/api")
app.include_router(group_missions.router, prefix="/api")
app.include_router(friends.router, prefix="/api")
app.include_router(ranking.router, prefix="/api")
app.include_router(utils.router, prefix="/api")

@app.get("/api/home")
async def home(day: date, response: Response, user=Depends(get_current_user), db=Depends(get_db)):
    """Render the home screen with one consistent per-request snapshot."""
    response.headers["Cache-Control"] = "private, no-store"
    return {
        "user": UserResponse.model_validate(user).model_dump(exclude={"email"}),
        "missions": routines.history(user, db),
        "groups": await group_missions.get_my_groups(day.isoformat(), user, db),
        "recommended": await group_missions.get_recommended(user, db),
        "friends": await users.get_random_users(3, user, db),
    }


@app.get("/")
async def root():
    return {
        "message": "Zero Waste Routine API",
        "version": "1.0.0",
        "docs": "/docs"
    }

@app.get("/health")
@app.get("/api/health")
def health_check(response: Response, db=Depends(get_db)):
    db.execute(text("SELECT 1 FROM users LIMIT 1"))
    response.headers["Cache-Control"] = "no-store"
    storage = "blob" if os.getenv("BLOB_READ_WRITE_TOKEN") and not os.getenv("DATABASE_URL") else engine.dialect.name
    return {"status": "healthy", "storage": storage}

if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=8000)


