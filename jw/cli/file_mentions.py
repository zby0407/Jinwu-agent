"""Compatibility alias for shared file-mention helpers."""

import sys

from jw import file_mentions as _shared

sys.modules[__name__] = _shared
