"""Acceso a la demo sin registro."""

from fastapi import APIRouter, HTTPException, status

from app import demo
from app.config import settings

router = APIRouter(prefix="/v1/demo", tags=["Demo"])


@router.post("/session")
async def demo_session() -> dict:
    """Entra en «Estudio Cronos (demo)» como Visitante durante 2 horas, sin cuenta."""
    if not settings.demo_enabled:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "La demo no está disponible en este servidor")
    await demo.ensure_seeded()
    token, expires = demo.issue_visitor_token()
    return {"access_token": token, "token_type": "Bearer", "expires_at": expires, "studio": demo.DEMO_SLUG}
