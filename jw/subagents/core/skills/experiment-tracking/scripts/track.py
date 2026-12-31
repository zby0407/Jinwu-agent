"""Run inside the original execution sandbox. No host or network service."""

import json
import os
import re
import argparse
import subprocess
import sys
import tempfile
import time
from pathlib import Path


def diagnose(text):
    patterns = [
        (
            "data_conflict",
            r"conflict|leakage|conflicting|duplicate id|invalid unit|数据冲突|泄漏",
        ),
        (
            "network",
            r"timed? ?out|temporary failure|connection (?:reset|aborted)|HTTP (?:Error )?(?:429|50[234])",
        ),
        (
            "resource",
            r"resource temporarily unavailable|thread creation failed|can't start new thread|pthread_create|openblas.*failed",
        ),
        ("program", r"traceback|syntaxerror|assertionerror|valueerror"),
    ]
    return next(
        (label for label, pattern in patterns if re.search(pattern, text, re.I)),
        "unknown",
    )


def main(path: Path, command: list[str], retries=0, timeout=0) -> int:
    if (
        path.is_absolute()
        or ".." in path.parts
        or path.parts[:1] != ("work",)
        or path.suffix != ".json"
        or path.parent.resolve() != Path.cwd() / path.parent
    ):
        raise ValueError("状态文件须位于当前工作区 work/ 下")
    started = time.monotonic()

    def emit(status, **fields):
        data = dict(
            status=status, elapsed_seconds=int(time.monotonic() - started), **fields
        )
        with tempfile.NamedTemporaryFile(
            "w", dir=path.parent, delete=False, encoding="utf-8"
        ) as f:
            json.dump(data, f, ensure_ascii=False)
        try:
            if status == "running" and "pid" not in fields:
                os.link(f.name, path)
            else:
                # A Windows monitor may still have the old status file open.
                # Retry only publication, never the command itself.
                for attempt in range(5):
                    try:
                        os.replace(f.name, path)
                        break
                    except PermissionError:
                        if attempt == 4:
                            raise
                        time.sleep(0.01 * (attempt + 1))
        finally:
            Path(f.name).unlink(missing_ok=True)

    emit("running")
    attempts = []
    env = os.environ.copy()
    for index in range(retries + 1):
        log = path.with_suffix(f".retry-{index}.log" if index else ".log")
        try:
            with log.open("x+b") as output:
                with subprocess.Popen(
                    command,
                    stdin=subprocess.DEVNULL,
                    stdout=output,
                    stderr=subprocess.STDOUT,
                    env=env,
                ) as proc:
                    while True:
                        emit("running", pid=proc.pid, attempts=attempts)
                        remaining = (
                            timeout - (time.monotonic() - started) if timeout else 15
                        )
                        if remaining <= 0:
                            proc.kill()
                            proc.wait()
                            emit(
                                "failed",
                                error="运行预算耗尽，已终止直接子进程。",
                                attempts=attempts,
                            )
                            return 124
                        try:
                            code = proc.wait(timeout=min(remaining, 15))
                            break
                        except subprocess.TimeoutExpired:
                            pass
                output.seek(max(output.tell() - 8192, 0))
                diagnosis = (
                    diagnose(output.read().decode("utf-8", "replace"))
                    if code
                    else "success"
                )
        except (OSError, KeyboardInterrupt) as exc:
            emit("failed", error=f"{type(exc).__name__}: {exc}", attempts=attempts)
            raise
        attempt = dict(
            attempt=index + 1, exit_code=code, diagnosis=diagnosis, log=log.as_posix()
        )
        attempts.append(attempt)
        if not code:
            emit("completed", exit_code=0, attempts=attempts)
            return 0
        if index == retries or diagnosis not in {"network", "resource"}:
            emit(
                "failed",
                exit_code=code,
                error=f"退出码 {code}，{diagnosis}，日志见 {log.as_posix()}",
                attempts=attempts,
            )
            return code
        if diagnosis == "resource":
            env.update(
                OMP_NUM_THREADS="1", OPENBLAS_NUM_THREADS="1", MKL_NUM_THREADS="1"
            )
            attempt["repair"] = "limit_threads"
        else:
            attempt["repair"] = "backoff"
            time.sleep(2**index)
        if timeout and time.monotonic() - started >= timeout:
            emit("failed", error="运行预算耗尽，停止重试。", attempts=attempts)
            return 124


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--background", action="store_true")
    parser.add_argument("--retries", type=int, choices=(0, 1, 2), default=0)
    parser.add_argument("--timeout", type=int, default=0)
    parser.add_argument("status", type=Path)
    parser.add_argument("command", nargs=argparse.REMAINDER)
    args = parser.parse_args()
    if (
        not args.command
        or args.timeout < 0
        or (args.retries and not 1 <= args.timeout <= 604800)
    ):
        parser.error("请提供命令，重试须明确 1–604800 秒总预算。")
    if args.background:
        if args.status.exists():
            parser.error("状态路径已被使用")
        proc = subprocess.Popen(
            [
                sys.executable,
                __file__,
                "--retries",
                str(args.retries),
                "--timeout",
                str(args.timeout),
                str(args.status),
                *args.command,
            ],
            start_new_session=True,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        for _ in range(100):
            if args.status.is_file():
                print(
                    json.dumps(dict(pid=proc.pid, status_file=args.status.as_posix()))
                )
                raise SystemExit(0)
            if proc.poll() is not None:
                break
            time.sleep(0.05)
        raise SystemExit("未确认启动，请检查登记状态，勿重复启动")
    raise SystemExit(main(args.status, args.command, args.retries, args.timeout))
