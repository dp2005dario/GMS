from fastapi import FastAPI, Response

from app import health
from app.routers import games, studios

app = FastAPI(
    title="GMS API",
    description="Game Management System architected for Pipeline Integration of Upcoming Titles",
    version="0.2.0",
)
app.include_router(studios.router)
app.include_router(games.router)


@app.get("/health", tags=["Sistema"])
async def get_health(response: Response) -> dict:
    result = await health.run_checks()
    if not result["ok"]:
        response.status_code = 503
    return result
