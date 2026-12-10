"""Tests for the Codex-native natural-language scheduling tools."""

from unittest.mock import patch


def test_schedule_task_creates_native_job():
    from jw.middleware.scheduler import schedule_task

    with patch(
        "jw.codex_runtime.cron_scheduler.create_job",
        return_value={"jobId": "job-7"},
    ) as create:
        result = schedule_task.invoke(
            {
                "name": "weather",
                "cron": "*/10 * * * *",
                "prompt": "search uk weather",
                "timezone": "Europe/London",
            }
        )

    assert "job-7" in result
    assert create.call_args.kwargs["timezone"] == "Europe/London"


def test_list_and_cancel_use_native_job_records():
    from jw.middleware.scheduler import cancel_scheduled_task, list_scheduled_tasks

    rows = [
        {
            "jobId": "job-7-abc",
            "name": "weather",
            "schedule": "*/10 * * * *",
            "enabled": True,
        }
    ]
    with (
        patch("jw.codex_runtime.cron_scheduler.list_jobs", return_value=rows),
        patch("jw.codex_runtime.cron_scheduler.delete_job") as delete,
    ):
        assert "weather" in list_scheduled_tasks.invoke({})
        result = cancel_scheduled_task.invoke({"cron_id": "job-7"})

    delete.assert_called_once_with("job-7-abc")
    assert "Cancelled" in result


def test_cancel_refuses_ambiguous_or_empty_prefix():
    from jw.middleware.scheduler import cancel_scheduled_task

    rows = [{"jobId": "abc-1"}, {"jobId": "abc-2"}]
    with (
        patch("jw.codex_runtime.cron_scheduler.list_jobs", return_value=rows),
        patch("jw.codex_runtime.cron_scheduler.delete_job") as delete,
    ):
        assert "Multiple" in cancel_scheduled_task.invoke({"cron_id": "abc"})
        assert "Provide" in cancel_scheduled_task.invoke({"cron_id": " "})

    delete.assert_not_called()
