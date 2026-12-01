"""Compatibility module alias for the canonical orchestration review store.

The implementation lives in ``jw.orchestration.review_store``. Aliasing the
module object preserves private test hooks and legacy monkeypatch seams while
making the orchestration package the canonical owner.
"""

import sys

from jw.orchestration import review_store as _review_store

sys.modules[__name__] = _review_store
