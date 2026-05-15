import json
from typing import Any

from redis.asyncio import Redis

from app.config import get_settings


def get_redis() -> Redis:
    settings = get_settings()
    return Redis.from_url(settings.redis_url, decode_responses=True)


async def get_json(redis: Redis, key: str) -> Any | None:
    raw = await redis.get(key)
    if raw is None:
        return None
    return json.loads(raw)


async def set_json(redis: Redis, key: str, value: Any, ex: int | None = None) -> None:
    await redis.set(key, json.dumps(value), ex=ex)
