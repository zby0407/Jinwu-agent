"""Compatibility module alias for the orchestration review driver.

The implementation lives in ``jw.orchestration.review_driver``. Aliasing the
module object (rather than copying symbols) preserves the historical
monkeypatch seam used by existing tests and integrations.
"""

import sys

from jw.orchestration import review_driver as _driver

sys.modules[__name__] = _driver
