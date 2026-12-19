from __future__ import annotations

import sys
import time
import uuid

from starlette.testclient import TestClient

from jw import background
from jw.http_api.http import app


def test_snapshot_all_and_http_list_and_stop(tmp_path) -> None:
    thread_id = f"bg-test-{uuid.uuid4().hex[:8]}"
    cmd = (
        f'"{sys.executable}" -c '
        "\"import time; print('hello-bg', flush=True); time.sleep(30)\""
    )
    process_id = background.launch(
        cmd,
        cwd=str(tmp_path),
        name="bg-smoke-test",
        origin_thread_id=thread_id,
    )
    client = TestClient(app)
    try:
        # Poll briefly until stdout flushes into the log file.
        matched = None
        deadline = time.time() + 3.0
        while time.time() < deadline:
            resp = client.get(
                "/api/background-processes",
                params={"thread_id": thread_id},
            )
            assert resp.status_code == 200
            assert resp.headers.get("cache-control") == "no-store"
            processes = resp.json()["processes"]
            matched = next(
                (item for item in processes if item["process_id"] == process_id),
                None,
            )
            if matched and "hello-bg" in matched["output_tail"]:
                break
            time.sleep(0.1)

        assert matched is not None
        assert matched["status"] == "running"
        assert matched["name"] == "bg-smoke-test"
        assert matched["command"] == cmd
        assert isinstance(matched["pid"], int)
        assert matched["pid"] > 0
        assert "hello-bg" in matched["output_tail"]

        # Passive UI polling must not mark the process observed by the thread.
        with background._LOCK:
            proc = background._PROCESSES[process_id]
            assert thread_id not in proc.last_checked_by_thread

        # PID liveness check reports running PID alive and bogus PID dead.
        alive_pid = matched["pid"]
        liveness_resp = client.get(
            "/api/background-processes",
            params={"thread_id": thread_id, "pids": f"{alive_pid},99999999"},
        )
        assert liveness_resp.status_code == 200
        pid_alive = liveness_resp.json()["pid_alive"]
        assert pid_alive[str(alive_pid)] is True
        assert pid_alive["99999999"] is False

        # Single process endpoint returns 200 for existing and 404 for unknown.
        detail_resp = client.get(f"/api/background-processes/{process_id}")
        assert detail_resp.status_code == 200
        assert detail_resp.json()["process"]["process_id"] == process_id

        missing_resp = client.get("/api/background-processes/nonexistent")
        assert missing_resp.status_code == 404

        # Stop endpoint terminates the process and reports stopped status.
        stop_resp = client.post(f"/api/background-processes/{process_id}/stop")
        assert stop_resp.status_code == 200
        stop_data = stop_resp.json()
        assert stop_data["process"]["status"] == "stopped"
        assert "Stopped" in stop_data["message"]

        # Unknown process stop returns 404.
        missing_stop = client.post("/api/background-processes/nonexistent/stop")
        assert missing_stop.status_code == 404
    finally:
        # Ensure no leaked process or global registry entry remains.
        try:
            background.stop(process_id)
        except Exception:
            pass
        with background._LOCK:
            background._PROCESSES.pop(process_id, None)
