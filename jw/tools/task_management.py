"""Task-management tools for conversations dispatched from the task board."""

from jw.tasks.agent_tools import TASK_AGENT_TOOLS

from .registry import register_tool_bundle

register_tool_bundle("task-management", TASK_AGENT_TOOLS)
