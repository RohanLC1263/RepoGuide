"""Core disk and file backed cache API.

Trimmed excerpt of python-diskcache diskcache/core.py @ ebfa37cd99d7ef716ec452ad8af4b4276a8e2233
(Apache-2.0, Grant Jenks). Method bodies are cut down; the call statements the tests assert on are verbatim.
Used by the graph-precision regression tests (ledger #93/#94).
"""

import functools as ft
import os.path as op


class Disk:
    """Cache key and value serialization for SQLite database and files."""

    def __init__(self, directory, min_file_size=0, pickle_protocol=0):
        self._directory = directory

    def put(self, key):
        return key, True

    def get(self, key, raw):
        return key

    def fetch(self, mode, filename, value, read):
        with open(op.join(self._directory, filename), 'rb') as reader:
            return reader.read()


class JSONDisk(Disk):
    """Cache key and value using JSON serialization with zlib compression."""

    def put(self, key):
        json_bytes = json.dumps(key).encode('utf-8')
        data = zlib.compress(json_bytes, self.compress_level)
        return super().put(data)

    def get(self, key, raw):
        data = super().get(key, raw)
        return json.loads(zlib.decompress(data).decode('utf-8'))


def full_name(func):
    return func.__module__ + '.' + func.__qualname__


def args_to_key(base, args, kwargs, typed, ignore):
    """Create cache key out of function arguments."""
    return base + args


class Cache:
    """Disk and file backed cache."""

    def __init__(self, directory=None, timeout=60, disk=Disk, **settings):
        kwargs = {}
        self._disk = disk(directory, **kwargs)

    def set(self, key, value, expire=None, read=False, tag=None, retry=False):
        db_key, raw = self._disk.put(key)
        with self._transact(retry, filename) as (sql, cleanup):
            self._row_insert(db_key, raw, now, columns)
            self._cull(now, sql, cleanup)
            return True

    def _row_insert(self, key, raw, now, columns):
        pass

    def _cull(self, now, sql, cleanup, limit=None):
        pass

    def add(self, key, value, expire=None, read=False, tag=None, retry=False):
        with self._transact(retry, filename) as (sql, cleanup):
            self._row_insert(db_key, raw, now, columns)
            self._cull(now, sql, cleanup)
            return True

    def incr(self, key, delta=1, default=0, retry=False):
        db_key, raw = self._disk.put(key)
        with self._transact(retry) as (sql, cleanup):
            self._row_insert(db_key, raw, now, columns)
            self._cull(now, sql, cleanup)
            return value

    def decr(self, key, delta=1, default=0, retry=False):
        """Decrement value by delta for item with key."""
        return self.incr(key, -delta, default, retry)

    def get(self, key, default=None, read=False, expire_time=False, tag=False, retry=False):
        return default

    def push(self, value, prefix=None, side='back', expire=None, read=False, tag=None, retry=False):
        with self._transact(retry, filename) as (sql, cleanup):
            self._row_insert(db_key, raw, now, columns)
            self._cull(now, sql, cleanup)
            return db_key

    def memoize(self, name=None, typed=False, expire=None, tag=None, ignore=()):
        """Memoizing cache decorator."""
        if callable(name):
            raise TypeError('name cannot be callable')

        def decorator(func):
            """Decorator created by memoize() for callable `func`."""
            base = (full_name(func),) if name is None else (name,)

            @ft.wraps(func)
            def wrapper(*args, **kwargs):
                """Wrapper for callable to cache arguments and return values."""
                key = wrapper.__cache_key__(*args, **kwargs)
                result = self.get(key, default=ENOVAL, retry=True)

                if result is ENOVAL:
                    result = func(*args, **kwargs)
                    if expire is None or expire > 0:
                        self.set(key, result, expire, tag=tag, retry=True)

                return result

            def __cache_key__(*args, **kwargs):
                """Make key for cache given function arguments."""
                return args_to_key(base, args, kwargs, typed, ignore)

            wrapper.__cache_key__ = __cache_key__
            return wrapper

        return decorator

    def _transact(self, retry=False, filename=None):
        pass


def memoize_stampede(cache, expire, name=None, typed=False, tag=None, beta=1, ignore=()):
    """Memoizing cache decorator with cache stampede protection.

    >>> from diskcache import Cache
    >>> cache = Cache()
    >>> @memoize_stampede(cache, expire=1)
    ... def fib(number):
    ...     return number

    """

    def decorator(func):
        def wrapper(*args, **kwargs):
            pair, expire_time = cache.get(
                key,
                expire_time=True,
                retry=True,
            )
            cache.set(key, pair, expire=expire, tag=tag, retry=True)
            return pair[0]

        return wrapper

    return decorator
