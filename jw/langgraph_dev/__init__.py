"""Compatibility imports for the shared HTTP APIs."""

from .._winloop import ensure_proactor_event_loop_policy

ensure_proactor_event_loop_policy()
