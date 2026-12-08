"""Small Redis-backed cache for public data shared across app instances."""
import json

from flask import current_app


MENU_CACHE_KEY = "suren:public:menu:v1"


def _client():
    url = current_app.config.get("REDIS_URL")
    if not url:
        return None
    client = current_app.extensions.get("public_cache_redis")
    if client is None:
        try:
            from redis import Redis
            client = Redis.from_url(url, socket_connect_timeout=0.2, socket_timeout=0.2,
                                    decode_responses=True)
            current_app.extensions["public_cache_redis"] = client
        except Exception as exc:
            current_app.logger.warning("Public Redis cache unavailable (%s)", type(exc).__name__)
            current_app.extensions["public_cache_redis"] = False
            return None
    return client if client is not False else None


def get_menu_cache():
    client = _client()
    if client is None:
        return None
    try:
        value = client.get(MENU_CACHE_KEY)
        return json.loads(value) if value else None
    except Exception as exc:
        current_app.logger.warning("Public Redis cache read failed (%s)", type(exc).__name__)
        return None


def set_menu_cache(value, ttl=60):
    client = _client()
    if client is None:
        return
    try:
        client.setex(MENU_CACHE_KEY, ttl, json.dumps(value, separators=(",", ":")))
    except Exception as exc:
        current_app.logger.warning("Public Redis cache write failed (%s)", type(exc).__name__)


def invalidate_menu_cache():
    client = _client()
    if client is None:
        return
    try:
        client.delete(MENU_CACHE_KEY)
    except Exception as exc:
        current_app.logger.warning("Public Redis cache invalidation failed (%s)", type(exc).__name__)
