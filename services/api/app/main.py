from fastapi import FastAPI, Response

from app import health

app = FastAPI(
    title="GMS API",
    description="Game Management System architected for Pipeline Integration of Upcoming Titles",
    version="0.1.0",
)


@app.get("/health")
async def get_health(response: Response) -> dict:
    result = await health.run_checks()
    if not result["ok"]:
        response.status_code = 503
    return result
