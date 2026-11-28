from fastapi import APIRouter

from app.api.routes import (
    ai,
    appointments,
    auth,
    bookings,
    care,
    engagements,
    escalations,
    followups,
    intake,
    labs,
    providers,
    referrals,
    reviews,
    trackb,
    voice,
)
from app.api.ws import router as ws_router

api_router = APIRouter()
api_router.include_router(auth.router)
api_router.include_router(intake.router)
api_router.include_router(providers.router)
api_router.include_router(appointments.router)
api_router.include_router(followups.router)
api_router.include_router(escalations.router)
api_router.include_router(reviews.router)
api_router.include_router(voice.router)
api_router.include_router(labs.router)
api_router.include_router(bookings.router)
api_router.include_router(referrals.router)
api_router.include_router(engagements.router)
api_router.include_router(ai.router)
api_router.include_router(care.router)
api_router.include_router(trackb.router)


def include_ws(app) -> None:
    app.include_router(ws_router)
