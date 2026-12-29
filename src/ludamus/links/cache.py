import hashlib
from time import time

from django.core.cache import cache

from ludamus.pacts.cache import CounterProtocol
from ludamus.pacts.mcp import AuthorizationCodeStoreProtocol, McpIssuedCode


class DjangoCache:
    @staticmethod
    def get(key: str) -> object:
        result: object = cache.get(key)
        return result

    @staticmethod
    def set(key: str, value: object, timeout: int | None = None) -> None:
        cache.set(key, value, timeout)


class DjangoCacheCounter(CounterProtocol):
    """A fixed window per key, aligned to the clock.

    The window number sits in the cache key, so a window ends on schedule
    whatever expiry the backend gives a row after `incr`: Django's `incr`
    rewrites the row with the default timeout where the backend has no
    native one, as the database cache production uses does. That cache also
    reads then writes, so a burst of parallel hits can undercount by a few.
    """

    @staticmethod
    def hit(key: str, *, window_seconds: int) -> int:
        windowed = f"{key}:{int(time()) // window_seconds}"
        cache.add(windowed, 0, window_seconds)
        try:
            return int(cache.incr(windowed))
        except ValueError:
            # NOTE: the row expired between add and incr; this hit starts it again.
            cache.add(windowed, 1, window_seconds)
            return 1


class CacheAuthorizationCodeStore(AuthorizationCodeStoreProtocol):
    """Single-use OAuth codes in the shared cache (the DB cache in production).

    Keys are hashed so the cache table never holds a redeemable code.
    """

    @staticmethod
    def put(code: str, issued: McpIssuedCode, *, ttl_seconds: int) -> None:
        cache.set(_code_key(code), issued, ttl_seconds)

    @staticmethod
    def take(code: str) -> McpIssuedCode | None:
        key = _code_key(code)
        issued: McpIssuedCode | None = cache.get(key)
        # `delete` reports whether this call removed the row, so of two
        # concurrent redemptions only one sees True.
        if issued is None or not cache.delete(key):
            return None
        return issued


def _code_key(code: str) -> str:
    return f"mcp_oauth_code:{hashlib.sha256(code.encode()).hexdigest()}"
