"""Transactional storage shared by HTTP, LangGraph, and Codex MCP."""

from __future__ import annotations

import json
import sqlite3
from contextlib import contextmanager
from pathlib import Path


def encode(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


class TaskStore:
    def __init__(self, base: str | Path):
        self.base = Path(base).expanduser().resolve()
        self.root = self.base / ".jw-tasks"
        self.root.mkdir(parents=True, exist_ok=True)
        if self.root.is_symlink() or not self.root.is_dir():
            raise OSError("Task storage cannot be a symbolic link")
        self.path = self.root / "tasks.sqlite3"
        if self.path.is_symlink():
            raise OSError("Task database cannot be a symbolic link")
        artifacts = self.root / "artifacts"
        artifacts.mkdir(exist_ok=True)
        if artifacts.is_symlink() or not artifacts.is_dir():
            raise OSError("Task artifact storage cannot be a symbolic link")
        with self.transaction() as conn:
            if conn.execute("PRAGMA user_version").fetchone()[0] > 1:
                raise OSError("Task database was created by a newer version")
            conn.execute(
                "CREATE TABLE IF NOT EXISTS meta (name TEXT PRIMARY KEY, value INTEGER NOT NULL)"
            )
            conn.executemany(
                "INSERT OR IGNORE INTO meta VALUES (?,?)",
                (("revision", 0), ("sequence", 0), ("swarm_sequence", 0)),
            )
            conn.execute("""
                CREATE TABLE IF NOT EXISTS tasks (
                    id TEXT PRIMARY KEY, code TEXT NOT NULL UNIQUE,
                    document TEXT NOT NULL CHECK(json_valid(document)),
                    CHECK(COALESCE(json_extract(document, '$.status'), '') != 'done' OR
                        (COALESCE(json_type(document, '$.result'), '') = 'object' AND
                         (COALESCE(json_type(document, '$.result.conclusion'), '') = 'text' AND
                          length(trim(json_extract(document, '$.result.conclusion'))) > 0 OR
                          COALESCE(json_type(document, '$.result.artifacts'), '') = 'array' AND
                          json_array_length(document, '$.result.artifacts') > 0)))
                )""")
            conn.execute("""
                CREATE TABLE IF NOT EXISTS records (
                    task_id TEXT NOT NULL REFERENCES tasks(id), kind TEXT NOT NULL, id TEXT NOT NULL,
                    document TEXT NOT NULL CHECK(json_valid(document)), PRIMARY KEY(task_id, kind, id)
                )""")
            conn.execute("""
                CREATE INDEX IF NOT EXISTS idx_records_inbox
                ON records(kind) WHERE kind='inbox'""")
            conn.execute("""
                CREATE TABLE IF NOT EXISTS dispatches (
                    id TEXT PRIMARY KEY, task_id TEXT NOT NULL REFERENCES tasks(id),
                    document TEXT NOT NULL CHECK(json_valid(document))
                )""")
            conn.execute("""
                CREATE TABLE IF NOT EXISTS mutations (
                    scope TEXT NOT NULL, key TEXT NOT NULL, hash TEXT NOT NULL, response TEXT NOT NULL,
                    PRIMARY KEY(scope, key)
                )""")
            conn.execute("""
                CREATE TABLE IF NOT EXISTS bot_outbox (
                    batch TEXT PRIMARY KEY, task_id TEXT NOT NULL,
                    cursor_from INTEGER NOT NULL, cursor_to INTEGER NOT NULL,
                    state TEXT NOT NULL, turn_id TEXT, attempts INTEGER NOT NULL DEFAULT 0,
                    message TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
                    recipient TEXT
                )""")
            if not any(
                row["name"] == "recipient"
                for row in conn.execute("PRAGMA table_info(bot_outbox)")
            ):
                conn.execute("ALTER TABLE bot_outbox ADD COLUMN recipient TEXT")
            conn.execute("""
                CREATE TABLE IF NOT EXISTS bot_task_cursor (
                    task_id TEXT PRIMARY KEY, cursor INTEGER NOT NULL
                )""")
            conn.execute("""
                CREATE TABLE IF NOT EXISTS bot_swarms (
                    id TEXT PRIMARY KEY,
                    code TEXT NOT NULL UNIQUE,
                    status TEXT NOT NULL,
                    document TEXT NOT NULL CHECK(json_valid(document)),
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                )""")
            conn.execute("""
                CREATE TABLE IF NOT EXISTS bot_swarm_branches (
                    swarm_id TEXT NOT NULL REFERENCES bot_swarms(id),
                    branch_key TEXT NOT NULL,
                    task_id TEXT,
                    document TEXT NOT NULL CHECK(json_valid(document)),
                    PRIMARY KEY(swarm_id, branch_key)
                )""")
            conn.execute("""
                CREATE INDEX IF NOT EXISTS idx_bot_swarm_branches_task_id
                    ON bot_swarm_branches(task_id)""")
            conn.execute("PRAGMA user_version=1")

    @contextmanager
    def transaction(self, *, write=True):
        conn = sqlite3.connect(self.path, timeout=10, isolation_level=None)
        conn.row_factory = sqlite3.Row
        try:
            conn.execute("PRAGMA foreign_keys=ON")
            conn.execute("PRAGMA journal_mode=WAL")
            conn.execute("PRAGMA busy_timeout=10000")
            conn.execute("BEGIN IMMEDIATE" if write else "BEGIN")
            yield conn
            conn.commit()
        except BaseException:
            conn.rollback()
            raise
        finally:
            conn.close()

    @staticmethod
    def revision(conn):
        return conn.execute("SELECT value FROM meta WHERE name='revision'").fetchone()[
            0
        ]

    @staticmethod
    def next_value(conn, name):
        conn.execute("UPDATE meta SET value=value+1 WHERE name=?", (name,))
        return conn.execute("SELECT value FROM meta WHERE name=?", (name,)).fetchone()[
            0
        ]

    @staticmethod
    def get_value(conn, name, default=0):
        row = conn.execute("SELECT value FROM meta WHERE name=?", (name,)).fetchone()
        return row[0] if row is not None else default

    @staticmethod
    def set_value(conn, name, value):
        conn.execute(
            "INSERT INTO meta(name,value) VALUES(?,?) "
            "ON CONFLICT(name) DO UPDATE SET value=excluded.value",
            (name, value),
        )
