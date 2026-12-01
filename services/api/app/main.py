from fastapi import Depends, FastAPI, Response

from app import health
from app.auth import current_user
from app.config import settings
from app.models import User
from app.routers import games, studios
from app.schemas import UserOut

app = FastAPI(
    title="GMS API",
    description=(
        "Game Management System architected for Pipeline Integration of Upcoming Titles.\n\n"
        "Pulsa **Authorize** para iniciar sesión o crear una cuenta."
    ),
    version="0.3.0",
    swagger_ui_init_oauth={
        "clientId": settings.oidc_client_id,
        "usePkceWithAuthorizationCodeGrant": True,
        "scopes": "openid email profile",
    },
)
app.include_router(studios.router)
app.include_router(games.router)


@app.get("/health", tags=["Sistema"])
async def get_health(response: Response) -> dict:
    result = await health.run_checks()
    if not result["ok"]:
        response.status_code = 503
    return result


@app.get("/v1/me", response_model=UserOut, tags=["Sistema"])
async def me(user: User = Depends(current_user)) -> User:
    return user
