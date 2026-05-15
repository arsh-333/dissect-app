import re

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware

from app.cache import get_json, get_redis, set_json
from app.config import get_settings
from app.queue import get_queue_pool
from app.schemas import AnalyzeRequest, JobStatusResponse
from app.worker import create_job_id

VIDEO_ID_PATTERN = re.compile(r"^[A-Za-z0-9_-]{11}$")

settings = get_settings()
app = FastAPI(title=settings.app_name)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


def validate_video_id(video_id: str) -> None:
    if not VIDEO_ID_PATTERN.match(video_id):
        raise HTTPException(status_code=400, detail="Invalid YouTube videoId")


@app.get("/health")
async def health() -> dict:
    return {"ok": True}


@app.post("/analyze")
async def analyze(body: AnalyzeRequest) -> dict:
    video_id = body.videoId
    validate_video_id(video_id)

    redis = get_redis()
    cached = await get_json(redis, f"analysis:{video_id}")
    if cached is not None:
        await redis.aclose()
        return {"status": "cached", "data": cached}

    active_job_id = await redis.get(f"job:active:{video_id}")
    if active_job_id:
        await redis.aclose()
        return {"status": "queued", "jobId": active_job_id}

    job_id = create_job_id()
    queue = await get_queue_pool()
    await queue.enqueue_job("analyze_video", video_id, job_id)

    await redis.set(f"job:active:{video_id}", job_id, ex=3600)
    await set_json(redis, f"job:status:{job_id}", {"status": "queued", "jobId": job_id}, ex=3600)

    await queue.aclose()
    await redis.aclose()
    return {"status": "queued", "jobId": job_id}


@app.get("/status/{job_id}", response_model=JobStatusResponse)
async def status(job_id: str) -> dict:
    redis = get_redis()
    current = await get_json(redis, f"job:status:{job_id}")
    await redis.aclose()

    if current is None:
        return {"status": "missing", "jobId": job_id}
    return current


@app.get("/analysis/{video_id}")
async def analysis(video_id: str) -> dict:
    validate_video_id(video_id)

    redis = get_redis()
    cached = await get_json(redis, f"analysis:{video_id}")
    await redis.aclose()

    if cached is None:
        raise HTTPException(status_code=404, detail="Analysis not found")

    return cached
