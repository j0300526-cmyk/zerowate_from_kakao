<div align="center">

# 🌱 Zero Waste Routine

**매일의 친환경 실천을 루틴으로 만들고, 그룹과 함께 이어가는 모바일 웹 서비스**

[![React](https://img.shields.io/badge/React-18-61DAFB?logo=react&logoColor=white)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![FastAPI](https://img.shields.io/badge/FastAPI-0.115-009688?logo=fastapi&logoColor=white)](https://fastapi.tiangolo.com/)
[![Vercel](https://img.shields.io/badge/Vercel-Deployed-000000?logo=vercel&logoColor=white)](https://zero-waste-routine.vercel.app/)

### [🚀 Production Site](https://zero-waste-routine.vercel.app/)

</div>

## Preview

<table>
  <tr>
    <td align="center"><b>홈 · 개인 루틴</b></td>
    <td align="center"><b>그룹 미션</b></td>
    <td align="center"><b>리더보드</b></td>
    <td align="center"><b>마이페이지</b></td>
  </tr>
  <tr>
    <td><img src="./docs/screenshots/home.png" alt="홈 화면" width="220" /></td>
    <td><img src="./docs/screenshots/groups.png" alt="그룹 미션 화면" width="220" /></td>
    <td><img src="./docs/screenshots/ranking.png" alt="리더보드 화면" width="220" /></td>
    <td><img src="./docs/screenshots/profile.png" alt="마이페이지 화면" width="220" /></td>
  </tr>
</table>

## 프로젝트 소개

환경을 위한 행동은 거창한 목표보다 작은 실천을 꾸준히 이어가는 것이 중요합니다. Zero Waste Routine은 일별 미션과 주간 루틴을 기록하고, 그룹 챌린지와 랭킹을 통해 친환경 행동을 자연스럽게 지속할 수 있도록 만든 서비스입니다.

포트폴리오 데모는 로그인 없이 바로 체험할 수 있는 브라우저별 게스트 모드로 동작합니다.

- **운영 사이트:** [https://zero-waste-routine.vercel.app/](https://zero-waste-routine.vercel.app/)
- **운영 브랜치:** `main`

## 주요 기능

- **개인 루틴** — 날짜별 친환경 미션 추가, 완료 체크, 주간 루틴 관리
- **그룹 챌린지** — 그룹 생성·참여, 참여자 확인, 공동 미션 수행
- **친구 초대** — 친구 추천과 그룹 초대, 수락·거절 흐름
- **리더보드** — 개인·그룹별 친환경 실천 점수와 순위 확인
- **프로필** — 닉네임, 소개, 프로필 색상과 활동 통계 관리
- **게스트 데모** — 회원가입이나 로그인 없이 핵심 기능 즉시 체험

## 기술 스택

| 영역 | 기술 |
| --- | --- |
| Frontend | React 18, TypeScript, Vite, Tailwind CSS |
| Backend | Python, FastAPI, SQLAlchemy, Pydantic |
| Database | SQLite (데모), PostgreSQL 호환 |
| Deployment | Vercel Services, Vercel Functions |
| Test | Pytest, FastAPI TestClient |

## 아키텍처

```text
Browser
   ├─ /          → Vite + React 정적 프런트엔드
   └─ /api/*     → FastAPI Vercel Function
                         └─ SQLAlchemy → SQLite / PostgreSQL
```

프런트엔드와 백엔드를 하나의 Vercel 프로젝트로 배포하며, `/api/*`와 `/health` 요청을 FastAPI 서비스로 전달합니다.
운영 주소는 `https://zero-waste-routine.vercel.app/`입니다.

## 로컬 실행

### 1. 백엔드

```bash
cd backend
python -m venv .venv

# macOS / Linux
source .venv/bin/activate

# Windows
.venv\Scripts\activate

pip install -r requirements.txt
python init_data.py
uvicorn main:app --reload --port 8000
```

### 2. 프런트엔드

```bash
npm ci
npm run dev
```

- Web: http://localhost:5173
- API Docs: http://localhost:8000/docs

## 테스트 및 빌드

```bash
pip install -r backend/requirements-dev.txt
pytest
npm run build
```

테스트에서는 별도 SQLite 파일을 사용하세요. 실제 서비스의 환경변수를 연결하지 마세요.

## 데모 데이터 안내

같은 브라우저에서 다시 방문하면 이전 기록이 표시됩니다. 브라우저의 사이트 데이터를 삭제하거나 기기를 바꾸면 새 게스트로 시작합니다. 기존 브라우저에 저장된 개인 미션과 주간 루틴은 처음 방문할 때 한 번 가져오며 원본은 유지합니다. 프로필 이름, 점수, 연속 달성일은 리더보드에 표시됩니다.

공식 Vercel 프로젝트에서는 비공개 Blob에 압축한 SQLite 파일을 저장합니다. 요청마다 별도 사본을 열고 저장 시 버전을 확인합니다. 미리보기와 운영 기록은 서로 분리됩니다. 작은 포트폴리오 데모를 위한 방식으로, 데이터나 동시 접속이 많아지면 PostgreSQL에 데이터를 이전하고 `DATABASE_URL`을 설정하세요. 다른 DB로 자동 이전되지는 않습니다.

- `GET /api/health`와 `GET /health`로 저장소 연결을 확인합니다.
- `GET /api/routines`로 현재 게스트의 개인 기록을 불러옵니다.
- `POST /api/routines`는 선택한 날부터 일요일까지 하루 최대 세 개의 루틴을 등록합니다.
- 연속 달성일은 한국 시간 기준으로 오늘부터 하루에 한 개 이상 완료한 날짜를 셉니다.

## 프로젝트 구조

```text
.
├── src/                    # React 프런트엔드
│   ├── api/                # API 클라이언트
│   ├── components/         # 공통 UI 컴포넌트
│   └── pages/              # 주요 화면
├── backend/
│   ├── routers/            # FastAPI 라우터
│   ├── tests/              # API 테스트
│   ├── models.py           # SQLAlchemy 모델
│   └── main.py             # FastAPI 진입점
├── docs/screenshots/       # README용 실제 서비스 화면
└── vercel.json             # Vercel 멀티 서비스 설정
```
