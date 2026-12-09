"""Tests for Codex-native scheduled-task commands."""

from unittest.mock import MagicMock, patch


def _ctx():
    from jw.commands.base import CommandContext

    ui = MagicMock()
    return CommandContext(agent=None, thread_id="tid", ui=ui), ui


async def test_add_creates_native_scheduled_job():
    from jw.commands.implementation.schedule import ScheduleCommand

    ctx, ui = _ctx()
    with patch(
        "jw.codex_runtime.cron_scheduler.create_job",
        return_value={"jobId": "job-9"},
    ) as create:
        await ScheduleCommand().execute(
            ctx, ["add", "*/10", "*", "*", "*", "*", "search", "weather"]
        )

    assert create.call_args.kwargs["schedule"] == "*/10 * * * *"
    assert create.call_args.kwargs["prompt"] == "search weather"
    assert "job-9" in ui.append_system.call_args.args[0]


async def test_list_renders_native_jobs():
    from jw.commands.implementation.schedule import ScheduleCommand

    ctx, ui = _ctx()
    with patch(
        "jw.codex_runtime.cron_scheduler.list_jobs",
        return_value=[
            {
                "jobId": "job-12345",
                "name": "daily",
                "schedule": "0 9 * * *",
                "enabled": True,
                "nextRunAt": "2026-06-25T09:00:00Z",
            }
        ],
    ):
        await ScheduleCommand().execute(ctx, ["list"])

    ui.mount_renderable.assert_called_once()
