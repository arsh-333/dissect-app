import asyncio
import uuid

from arq.connections import RedisSettings

from app.cache import get_json, set_json
from app.config import get_settings


def build_mock_analysis(video_id: str) -> dict:
    return {
        "videoId": video_id,
        "claims": [
            {
                "id": "claim-1",
                "text": "The creator's central argument is broadly correct.",
                "agree": 0.61,
                "disagree": 0.23,
                "neutral": 0.16,
            },
            {
                "id": "claim-2",
                "text": "The audience rejects the creator's strongest prediction.",
                "agree": 0.34,
                "disagree": 0.49,
                "neutral": 0.17,
            },
        ],
        "consensusGap": (
            "The audience follows the creator's framing, but not their most confident conclusion."
        ),
        "alignmentScore": 0.47,
        "qualityScore": 0.63,
    }


async def analyze_video(ctx: dict, video_id: str, job_id: str) -> None:
    redis = ctx["redis"]
    try:
        await set_json(redis, f"job:status:{job_id}", {"status": "active", "jobId": job_id}, ex=3600)

        # This sleep stands in for transcript fetch, comments fetch, and LLM work.
        await asyncio.sleep(3)

        analysis = build_mock_analysis(video_id)
        await set_json(redis, f"analysis:{video_id}", analysis, ex=86400)
        await set_json(redis, f"job:status:{job_id}", {"status": "complete", "jobId": job_id}, ex=3600)
    except Exception:
        await set_json(redis, f"job:status:{job_id}", {"status": "failed", "jobId": job_id}, ex=3600)
        raise
    finally:
        await redis.delete(f"job:active:{video_id}")


async def startup(ctx: dict) -> None:
    ctx["redis"] = ctx["redis_pool"]


def create_job_id() -> str:
    return str(uuid.uuid4())


settings = get_settings()


class WorkerSettings:
    functions = [analyze_video]
    redis_settings = RedisSettings.from_dsn(settings.redis_url)
    on_startup = startup
