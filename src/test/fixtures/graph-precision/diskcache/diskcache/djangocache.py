"""Django-compatible disk and file backed cache.

Trimmed excerpt of python-diskcache diskcache/djangocache.py @ ebfa37cd99d7ef716ec452ad8af4b4276a8e2233
(Apache-2.0, Grant Jenks). The call statements the tests assert on are verbatim.
"""

from django.core.cache.backends.base import BaseCache

from .core import ENOVAL, args_to_key, full_name
from .fanout import FanoutCache


class DjangoCache(BaseCache):
    """Django-compatible disk and file backed cache."""

    def __init__(self, directory, params):
        super().__init__(params)
        shards = params.get('SHARDS', 8)
        timeout = params.get('DATABASE_TIMEOUT', 0.010)
        options = params.get('OPTIONS', {})
        self._cache = FanoutCache(directory, shards, timeout, **options)

    def get(self, key, default=None, version=None, read=False, expire_time=False, tag=False, retry=False):
        key = self.make_key(key, version=version)
        return self._cache.get(key, default, read, expire_time, tag, retry)

    def incr(self, key, delta=1, version=None, default=None, retry=True):
        key = self.make_key(key, version=version)
        return self._cache.incr(key, delta, default, retry)

    def decr(self, key, delta=1, version=None, default=None, retry=True):
        return self.incr(key, -delta, version, default, retry)
