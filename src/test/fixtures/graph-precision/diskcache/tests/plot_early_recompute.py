"""Early Recomputation Measurements

Trimmed excerpt of python-diskcache tests/plot_early_recompute.py @ ebfa37cd99d7ef716ec452ad8af4b4276a8e2233
(Apache-2.0, Grant Jenks). The call statements the tests assert on are verbatim.
"""

import diskcache as dc


def main():
    cache = dc.Cache('/tmp/cache')
    options = {
        ('Early Recomputation', 'early-recomputation.png'): [
            dc.memoize_stampede(cache, expire=1),
        ],
    }

    for (option, filename), decorators in options.items():
        worker_times = []
        worker = make_worker(worker_times)
        for decorator in reversed(decorators):
            worker = decorator(worker)

        worker()
