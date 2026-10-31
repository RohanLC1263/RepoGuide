"""Persistent Data Types

Trimmed excerpt of python-diskcache diskcache/persistent.py @ ebfa37cd99d7ef716ec452ad8af4b4276a8e2233
(Apache-2.0, Grant Jenks). Method bodies are cut down; the call statements the tests assert on are verbatim.
"""

from .core import ENOVAL, Cache


class Deque(Sequence):
    """Persistent sequence with double-ended queue semantics."""

    def __init__(self, iterable=(), directory=None, maxlen=None):
        self._cache = Cache(directory, eviction_policy='none')
        self._maxlen = float('inf') if maxlen is None else maxlen
        self._extend(iterable)

    @classmethod
    def fromcache(cls, cache, iterable=(), maxlen=None):
        """Initialize deque using `cache`."""
        # pylint: disable=no-member,protected-access
        self = cls.__new__(cls)
        self._cache = cache
        self._maxlen = float('inf') if maxlen is None else maxlen
        self._extend(iterable)
        return self

    def append(self, value):
        """Add `value` to back of deque.

        >>> deque = Deque()
        >>> deque.append('a')
        >>> deque.append('b')
        >>> deque.append('c')
        >>> list(deque)
        ['a', 'b', 'c']

        :param value: value to add to back of deque

        """
        with self._cache.transact(retry=True):
            self._cache.push(value, retry=True)
            if len(self._cache) > self._maxlen:
                self._popleft()

    def popleft(self):
        """Remove and return value at front of deque."""
        default = None, ENOVAL
        _, value = self._cache.pull(default=default, retry=True)
        if value is ENOVAL:
            raise IndexError('pop from an empty deque')
        return value

    _popleft = popleft
