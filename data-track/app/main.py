from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse

from .catalog import seed_catalog
from .config import settings
from .db import SessionLocal, engine
from .models import Base
from .routers import bookings, dashboard, engagement, labs, patients, referrals

STATIC = Path(__file__).parent / "static"


@asynccontextmanager
async def lifespan(_: FastAPI):
    Base.metadata.create_all(engine)
    with SessionLocal() as db:
        seed_catalog(db)
        db.commit()
    yield


app = FastAPI(
    title="Gura Hospital - Track B data & workflow API",
    description=(
        "Lab result tracker, camp referral follow-up, booking intake and post-visit loop. "
        "Synthetic (Synthea) data only. Send `X-Actor` (e.g. `staff:reception-1`, `ai:claude`) on "
        "writes so the audit trail records who did what."
    ),
    version="0.1.0",
    lifespan=lifespan,
)
app.add_middleware(
    CORSMiddleware, allow_origins=[o.strip() for o in settings.cors_origins.split(",")],
    allow_methods=["*"], allow_headers=["*"],
)
for r in (patients, labs, referrals, bookings, engagement, dashboard):
    app.include_router(r.router)


@app.get("/health", tags=["meta"])
def health():
    return {"status": "ok"}


@app.get("/admin", include_in_schema=False)
def admin_page():
    return FileResponse(STATIC / "admin.html")


@app.get("/track", include_in_schema=False)
def patient_track_page():
    return FileResponse(STATIC / "track.html")
