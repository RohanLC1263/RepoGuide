"""Fanout cache automatically shards keys and values.

Trimmed excerpt of python-diskcache diskcache/fanout.py @ ebfa37cd99d7ef716ec452ad8af4b4276a8e2233
(Apache-2.0, Grant Jenks). The call statements the tests assert on are verbatim.
"""

import os.path as op

from .core import ENOVAL, Cache, Disk, Timeout


class FanoutCache:
    """Cache that shards keys and values."""

    def __init__(self, directory=None, shards=8, timeout=0.010, disk=Disk, **settings):
        self._shards = tuple(
            Cache(
                directory=op.join(directory, '%03d' % num),
                timeout=timeout,
                disk=disk,
                size_limit=size_limit,
                **settings,
            )
            for num in range(shards)
        )

    def set(self, key, value, expire=None, read=False, tag=None, retry=False):
        index = self._hash(key) % self._count
        shard = self._shards[index]
        return shard.set(key, value, expire, read, tag, retry)

    def incr(self, key, delta=1, default=0, retry=False):
        index = self._hash(key) % self._count
        shard = self._shards[index]
        return shard.incr(key, delta, default, retry)

    def decr(self, key, delta=1, default=0, retry=False):
        index = self._hash(key) % self._count
        shard = self._shards[index]
        return shard.decr(key, delta, default, retry)

    def get(self, key, default=None, read=False, expire_time=False, tag=False, retry=False):
        return default

    def read(self, key):
        handle = self.get(key, default=ENOVAL, read=True, retry=True)
        return handle

    def cache(self, name, timeout=60, disk=None, **settings):
        """Return Cache with given `name` in subdirectory."""
        _caches = self._caches
        parts = name.split('/')
        directory = op.join(self._directory, 'cache', *parts)
        temp = Cache(
            directory=directory,
            timeout=timeout,
            disk=self._disk if disk is None else Disk,
            **settings,
        )
        _caches[name] = temp
        return temp
