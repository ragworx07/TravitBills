from fastapi import APIRouter

router = APIRouter(tags=["health"])


# Async and database-free on purpose: it must answer even when every worker thread is busy.
@router.get("/health")
async def health_check() -> dict[str, str]:
    return {"status": "ok"}
