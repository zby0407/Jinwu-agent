"""Compatibility import for :mod:`jw.http_api.scientific_data_interfaces_api`."""

import sys

from jw.http_api import scientific_data_interfaces_api as _shared

sys.modules[__name__] = _shared
