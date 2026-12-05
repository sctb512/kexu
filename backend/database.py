from __future__ import annotations

import json
import hashlib
import sqlite3
import uuid
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any


DAYS = ["周一", "周二", "周三", "周四", "周五"]

DEFAULT_BELL_SCHEDULE = {
    "lessonMinutes": 40,
    "morningFirstStart": "08:10",
    "afternoonFirstStart": "13:35",
    "events": [
        {"session": "morning", "beforePeriod": 1, "durationMinutes": 10, "label": "预备"},
        {"session": "morning", "beforePeriod": 2, "durationMinutes": 15, "label": "眼保健操"},
        {"session": "morning", "beforePeriod": 3, "durationMinutes": 30, "label": "大课间"},
        {"session": "morning", "beforePeriod": 4, "durationMinutes": 15, "label": "课间休息"},
        {"session": "afternoon", "beforePeriod": 1, "durationMinutes": 10, "label": "预备"},
        {"session": "afternoon", "beforePeriod": 2, "durationMinutes": 15, "label": "眼保健操"},
        {"session": "afternoon", "beforePeriod": 3, "durationMinutes": 15, "label": "课间休息"},
    ],
}


DEFAULT_RULES = [
    {
        "id": "exact_weekly_hours",
        "label": "课程周课时准确",
        "description": "每个班级、每门科目必须排满课程与任课中填写的实际周课时",
        "enabled": True,
        "hard": True,
        "weight": "high",
    },
    {
        "id": "teacher_daily_limit",
        "label": "教师每日正课上限",
        "description": "每位教师每天正课不得超过 3 节",
        "enabled": True,
        "hard": True,
        "weight": "high",
    },
    {
        "id": "resource_conflict",
        "label": "班级、教师和场地不冲突",
        "description": "同一时段的班级、教师、教室和场地必须唯一",
        "enabled": True,
        "hard": True,
        "weight": "high",
    },
    {
        "id": "unavailable_slots",
        "label": "禁排时段不可占用",
        "description": "教师、班级、教室和场地的不可用时段不得安排课程",
        "enabled": True,
        "hard": True,
        "weight": "high",
    },
    {
        "id": "grade_schedule_boundary",
        "label": "年级作息边界",
        "description": "课程不得超出该年级设置的上午和下午正课节次",
        "enabled": True,
        "hard": True,
        "weight": "high",
    },
    {
        "id": "core_morning",
        "label": "语数外上午优先",
        "description": "上午优先科目尽量安排在各年级设置的上午课节",
        "enabled": True,
        "hard": False,
        "weight": "high",
    },
    {
        "id": "core_double_periods",
        "label": "主科每周约两次连堂",
        "description": "上午优先科目每周尽量安排约两天连续两节，课时不足时自动降低目标",
        "enabled": True,
        "hard": False,
        "weight": "high",
    },
    {
        "id": "non_core_afternoon",
        "label": "其他科目下午优先",
        "description": "未列入上午优先科目的课程尽量安排在下午",
        "enabled": True,
        "hard": False,
        "weight": "medium",
    },
    {
        "id": "core_early",
        "label": "上午前三节优先主科",
        "description": "上午优先科目尽量安排在精力更集中的第 1–3 节",
        "enabled": False,
        "hard": False,
        "weight": "medium",
    },
    {
        "id": "avoid_core_last",
        "label": "主科避开当日末节",
        "description": "上午优先科目尽量不安排在各年级当日最后一节",
        "enabled": True,
        "hard": False,
        "weight": "high",
    },
    {
        "id": "unpopular_balance",
        "label": "不利时段均匀",
        "description": "上午末节和当日末节按教师课时比例均匀分配",
        "enabled": True,
        "hard": False,
        "weight": "high",
    },
    {
        "id": "daily_balance",
        "label": "教师日负荷均衡",
        "description": "减少连续 3 节和单日课时过度集中",
        "enabled": True,
        "hard": False,
        "weight": "medium",
    },
    {
        "id": "avoid_three_consecutive",
        "label": "避免教师连续 3 节",
        "description": "尽量避免同一教师连续上 3 节正课，给自习和课后服务留出余量",
        "enabled": True,
        "hard": False,
        "weight": "high",
    },
    {
        "id": "avoid_first_last",
        "label": "避免首末节落在同一天",
        "description": "尽量避免同一教师同一天既上第一节又上最后一节",
        "enabled": True,
        "hard": False,
        "weight": "medium",
    },
    {
        "id": "subject_spread",
        "label": "同科跨日分散",
        "description": "同一班级同一科目尽量分散到不同日期",
        "enabled": True,
        "hard": False,
        "weight": "medium",
    },
    {
        "id": "teacher_gaps",
        "label": "减少教师空档",
        "description": "在不增加连续授课的前提下减少日内空档",
        "enabled": False,
        "hard": False,
        "weight": "low",
    },
    {
        "id": "unpopular_day_spread",
        "label": "不利课节跨日分散",
        "description": "同一教师的上午末节和当日末节尽量分散到不同日期",
        "enabled": True,
        "hard": False,
        "weight": "medium",
    },
    {
        "id": "subject_period_variety",
        "label": "同科课节位置多样",
        "description": "同一班级同一科目避免整周固定在同一个课节位置",
        "enabled": False,
        "hard": False,
        "weight": "low",
    },
]


class Database:
    def __init__(self, path: str, seed_demo: bool = False):
        self.path = Path(path)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.conn = sqlite3.connect(self.path)
        self.conn.row_factory = sqlite3.Row
        self.conn.execute("PRAGMA foreign_keys = ON")
        self.conn.execute("PRAGMA journal_mode = WAL")
        self._migrate()
        self._remove_legacy_demo_seed()
        if seed_demo:
            self._seed_demo()
        self._ensure_defaults()

    def close(self) -> None:
        self.conn.close()

    def _migrate(self) -> None:
        self.conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS teachers (
                id TEXT PRIMARY KEY,
                code TEXT UNIQUE NOT NULL,
                name TEXT NOT NULL,
                main_grades TEXT NOT NULL DEFAULT '[]',
                main_classes TEXT NOT NULL DEFAULT '[]',
                unavailable TEXT NOT NULL DEFAULT '[]'
            );
            CREATE TABLE IF NOT EXISTS classes (
                id TEXT PRIMARY KEY,
                code TEXT UNIQUE NOT NULL,
                name TEXT NOT NULL,
                grade TEXT NOT NULL,
                head_teacher TEXT NOT NULL DEFAULT '',
                classroom TEXT NOT NULL DEFAULT '',
                unavailable TEXT NOT NULL DEFAULT '[]'
            );
            CREATE TABLE IF NOT EXISTS resources (
                id TEXT PRIMARY KEY,
                code TEXT UNIQUE NOT NULL,
                name TEXT NOT NULL,
                type TEXT NOT NULL CHECK(type IN ('classroom', 'venue')),
                capacity INTEGER NOT NULL DEFAULT 0,
                unavailable TEXT NOT NULL DEFAULT '[]'
            );
            CREATE TABLE IF NOT EXISTS assignments (
                id TEXT PRIMARY KEY,
                class_id TEXT NOT NULL,
                subject TEXT NOT NULL,
                teacher_id TEXT NOT NULL,
                weekly_hours INTEGER NOT NULL,
                resource_id TEXT,
                FOREIGN KEY(class_id) REFERENCES classes(id),
                FOREIGN KEY(teacher_id) REFERENCES teachers(id),
                FOREIGN KEY(resource_id) REFERENCES resources(id)
            );
            CREATE TABLE IF NOT EXISTS grade_curriculum (
                id TEXT PRIMARY KEY,
                grade TEXT NOT NULL,
                subject TEXT NOT NULL,
                weekly_hours INTEGER NOT NULL,
                UNIQUE(grade, subject)
            );
            CREATE TABLE IF NOT EXISTS schedule_entries (
                id TEXT PRIMARY KEY,
                version_id TEXT NOT NULL,
                day INTEGER NOT NULL,
                period INTEGER NOT NULL,
                subject TEXT NOT NULL,
                teacher_id TEXT NOT NULL,
                class_id TEXT NOT NULL,
                resource_id TEXT,
                FOREIGN KEY(teacher_id) REFERENCES teachers(id),
                FOREIGN KEY(class_id) REFERENCES classes(id),
                FOREIGN KEY(resource_id) REFERENCES resources(id)
            );
            CREATE TABLE IF NOT EXISTS rules (
                id TEXT PRIMARY KEY,
                label TEXT NOT NULL,
                description TEXT NOT NULL,
                enabled INTEGER NOT NULL,
                hard INTEGER NOT NULL,
                weight TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS export_templates (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                export_type TEXT NOT NULL,
                file_name TEXT NOT NULL,
                file_path TEXT NOT NULL,
                active INTEGER NOT NULL DEFAULT 1,
                created_at TEXT NOT NULL,
                mapping_json TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS operations (
                id TEXT PRIMARY KEY,
                action TEXT NOT NULL,
                detail TEXT NOT NULL,
                created_at TEXT NOT NULL,
                undoable INTEGER NOT NULL,
                payload_json TEXT NOT NULL DEFAULT '{}',
                undone INTEGER NOT NULL DEFAULT 0
            );
            CREATE TABLE IF NOT EXISTS recovery_points (
                id TEXT PRIMARY KEY,
                reason TEXT NOT NULL,
                created_at TEXT NOT NULL,
                summary_json TEXT NOT NULL,
                snapshot_json TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS schedule_candidates (
                id TEXT PRIMARY KEY,
                created_at TEXT NOT NULL,
                source_fingerprint TEXT NOT NULL,
                payload_json TEXT NOT NULL
            );
            """
        )
        class_columns = {row["name"] for row in self.conn.execute("PRAGMA table_info(classes)")}
        if "unavailable" not in class_columns:
            self.conn.execute("ALTER TABLE classes ADD COLUMN unavailable TEXT NOT NULL DEFAULT '[]'")
        curriculum_count = self.conn.execute("SELECT COUNT(*) FROM grade_curriculum").fetchone()[0]
        if curriculum_count == 0:
            legacy_rows = self.conn.execute(
                """
                SELECT c.grade, a.subject, MAX(a.weekly_hours) weekly_hours
                FROM assignments a JOIN classes c ON c.id = a.class_id
                GROUP BY c.grade, a.subject
                """
            ).fetchall()
            self.conn.executemany(
                "INSERT OR IGNORE INTO grade_curriculum(id, grade, subject, weekly_hours) VALUES(?, ?, ?, ?)",
                [(f"curriculum-{uuid.uuid4().hex[:12]}", row["grade"], row["subject"], row["weekly_hours"]) for row in legacy_rows],
            )
        self.conn.commit()

    def _ensure_defaults(self) -> None:
        defaults = {
            "school_name": "未设置学校",
            "term_title": "未设置学期",
            "schedule_title": "课程表",
            "status": "等待导入数据",
            "current_version": "empty",
            "grade_periods": "{}",
            "bell_schedule": json.dumps(DEFAULT_BELL_SCHEDULE, ensure_ascii=False),
            "core_subjects": json.dumps(["语文", "数学", "英语"], ensure_ascii=False),
            "workflow_mode": "classic",
            "last_solved_at": "—",
        }
        with self.conn:
            for key, value in defaults.items():
                self.conn.execute("INSERT OR IGNORE INTO settings(key, value) VALUES(?, ?)", (key, value))
            for rule in DEFAULT_RULES:
                self.conn.execute(
                    "INSERT OR IGNORE INTO rules(id, label, description, enabled, hard, weight) VALUES(?, ?, ?, ?, ?, ?)",
                    (rule["id"], rule["label"], rule["description"], int(rule["enabled"]), int(rule["hard"]), rule["weight"]),
                )
                self.conn.execute(
                    "UPDATE rules SET label = ?, description = ? WHERE id = ?",
                    (rule["label"], rule["description"], rule["id"]),
                )

    def _remove_legacy_demo_seed(self) -> None:
        """Remove the untouched demo dataset shipped by releases before 1.1.

        The guard deliberately checks the complete synthetic signature. Any
        additional/imported record or changed school setting preserves the
        database, so upgrades never mistake real school data for demo content.
        """
        settings = dict(self.conn.execute("SELECT key, value FROM settings"))
        if settings.get("current_version") != "seed-version":
            return
        if settings.get("school_name") != "实验学校" or settings.get("term_title") != "2026年秋季学期":
            return
        expected_counts = {
            "teachers": 10,
            "classes": 3,
            "resources": 7,
            "assignments": 12,
            "grade_curriculum": 12,
            "schedule_entries": 35,
            "export_templates": 0,
            "operations": 1,
        }
        if any(self.conn.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0] != count for table, count in expected_counts.items()):
            return
        entry_ids = [row[0] for row in self.conn.execute("SELECT id FROM schedule_entries")]
        if not entry_ids or any(not entry_id.startswith("seed-") for entry_id in entry_ids):
            return
        with self.conn:
            for table in ("schedule_entries", "assignments", "grade_curriculum", "teachers", "classes", "resources", "operations"):
                self.conn.execute(f"DELETE FROM {table}")
            self.conn.execute(
                "DELETE FROM settings WHERE key IN ('school_name', 'term_title', 'status', 'current_version', 'last_solved_at')"
            )

    def _seed_demo(self) -> None:
        if self.conn.execute("SELECT COUNT(*) FROM settings").fetchone()[0] > 0:
            return
        settings = {
            "school_name": "实验学校",
            "term_title": "2026年秋季学期",
            "status": "草稿 · 已保存",
            "current_version": "seed-version",
        }
        self.conn.executemany("INSERT INTO settings(key, value) VALUES(?, ?)", settings.items())

        teacher_specs = [
            ("t-liu", "T001", "刘老师", ["七年级"], ["七（1）班"]),
            ("t-zhang", "T002", "张老师", ["七年级"], ["七（1）班", "七（2）班"]),
            ("t-li", "T003", "李老师", ["七年级"], ["七（1）班"]),
            ("t-wang", "T004", "王老师", ["七年级"], ["七（1）班"]),
            ("t-chen", "T005", "陈老师", ["七年级"], ["七（1）班"]),
            ("t-zhou", "T006", "周老师", ["七年级"], ["七（1）班"]),
            ("t-zhao", "T007", "赵老师", ["七年级"], ["七（1）班"]),
            ("t-sun", "T008", "孙老师", ["七年级"], ["七（1）班"]),
            ("t-wu", "T009", "吴老师", ["七年级"], ["七（1）班"]),
            ("t-lin", "T010", "林老师", ["七年级"], ["七（1）班"]),
        ]
        self.conn.executemany(
            "INSERT INTO teachers(id, code, name, main_grades, main_classes) VALUES(?, ?, ?, ?, ?)",
            [(i, c, n, json.dumps(g, ensure_ascii=False), json.dumps(cl, ensure_ascii=False)) for i, c, n, g, cl in teacher_specs],
        )
        classes = [
            ("c-701", "C701", "七（1）班", "七年级", "刘老师", "201教室"),
            ("c-702", "C702", "七（2）班", "七年级", "陈老师", "202教室"),
            ("c-801", "C801", "八（1）班", "八年级", "王老师", "301教室"),
        ]
        self.conn.executemany(
            "INSERT INTO classes(id, code, name, grade, head_teacher, classroom) VALUES(?, ?, ?, ?, ?, ?)", classes
        )
        resources = [
            ("r-201", "R201", "201教室", "classroom", 45),
            ("r-202", "R202", "202教室", "classroom", 45),
            ("r-301", "R301", "301教室", "classroom", 45),
            ("r-lab", "LAB1", "实验室1", "venue", 48),
            ("r-music", "MUSIC", "音乐室", "venue", 45),
            ("r-gym", "GYM", "体育馆", "venue", 120),
            ("r-computer", "PC1", "机房1", "venue", 50),
        ]
        self.conn.executemany(
            "INSERT INTO resources(id, code, name, type, capacity) VALUES(?, ?, ?, ?, ?)", resources
        )

        assignments = [
            ("a-语文", "c-701", "语文", "t-liu", 5, "r-201"),
            ("a-数学", "c-701", "数学", "t-zhang", 5, "r-201"),
            ("a-英语", "c-701", "英语", "t-li", 5, "r-201"),
            ("a-物理", "c-701", "物理", "t-wang", 3, "r-lab"),
            ("a-道法", "c-701", "道德与法治", "t-chen", 2, "r-201"),
            ("a-体育", "c-701", "体育", "t-zhou", 3, "r-gym"),
            ("a-地理", "c-701", "地理", "t-zhao", 2, "r-201"),
            ("a-生物", "c-701", "生物", "t-sun", 2, "r-lab"),
            ("a-历史", "c-701", "历史", "t-chen", 2, "r-201"),
            ("a-音乐", "c-701", "音乐", "t-sun", 2, "r-music"),
            ("a-信息", "c-701", "信息技术", "t-wu", 2, "r-computer"),
            ("a-美术", "c-701", "美术", "t-lin", 2, "r-201"),
        ]
        self.conn.executemany(
            "INSERT INTO assignments(id, class_id, subject, teacher_id, weekly_hours, resource_id) VALUES(?, ?, ?, ?, ?, ?)",
            assignments,
        )
        self.conn.executemany(
            "INSERT OR IGNORE INTO grade_curriculum(id, grade, subject, weekly_hours) VALUES(?, ?, ?, ?)",
            [
                (f"gc-7-{index}", "七年级", subject, hours)
                for index, (_, _, subject, _, hours, _) in enumerate(assignments, start=1)
            ],
        )
        for rule in DEFAULT_RULES:
            self.conn.execute(
                "INSERT INTO rules(id, label, description, enabled, hard, weight) VALUES(?, ?, ?, ?, ?, ?)",
                (rule["id"], rule["label"], rule["description"], int(rule["enabled"]), int(rule["hard"]), rule["weight"]),
            )

        subjects = [
            ["语文", "英语", "语文", "数学", "英语"],
            ["数学", "语文", "英语", "语文", "数学"],
            ["物理", "数学", "生物", "英语", "语文"],
            ["道德与法治", "物理", "体育", "历史", "物理"],
            ["地理", "生物", "历史", "物理", "美术"],
            ["体育", "音乐", "地理", "生物", "信息技术"],
            ["语文", "信息技术", "数学", "体育", "班会"],
        ]
        teacher_for = {
            "语文": ("t-liu", "刘老师", "r-201"),
            "数学": ("t-zhang", "张老师", "r-201"),
            "英语": ("t-li", "李老师", "r-201"),
            "物理": ("t-wang", "王老师", "r-lab"),
            "道德与法治": ("t-chen", "陈老师", "r-201"),
            "体育": ("t-zhou", "周老师", "r-gym"),
            "地理": ("t-zhao", "赵老师", "r-201"),
            "生物": ("t-sun", "孙老师", "r-lab"),
            "历史": ("t-chen", "陈老师", "r-201"),
            "音乐": ("t-sun", "孙老师", "r-music"),
            "信息技术": ("t-wu", "吴老师", "r-computer"),
            "美术": ("t-lin", "林老师", "r-201"),
            "班会": ("t-liu", "刘老师", "r-201"),
        }
        for period, row in enumerate(subjects, start=1):
            for day, subject in enumerate(row):
                teacher_id, _, resource_id = teacher_for[subject]
                self.conn.execute(
                    "INSERT INTO schedule_entries(id, version_id, day, period, subject, teacher_id, class_id, resource_id) VALUES(?, ?, ?, ?, ?, ?, ?, ?)",
                    (f"seed-{day}-{period}", "seed-version", day, period, subject, teacher_id, "c-701", resource_id),
                )
        self.add_operation("创建课表", "系统已创建 2026年秋季学期演示草稿", False, {})
        self.conn.commit()

    def get_setting(self, key: str, fallback: str = "") -> str:
        row = self.conn.execute("SELECT value FROM settings WHERE key = ?", (key,)).fetchone()
        return row[0] if row else fallback

    def set_setting(self, key: str, value: str) -> None:
        self.conn.execute(
            "INSERT INTO settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            (key, value),
        )

    _RECOVERY_TABLES = (
        "settings",
        "teachers",
        "classes",
        "resources",
        "grade_curriculum",
        "assignments",
        "schedule_entries",
        "rules",
    )

    def create_recovery_point(self, reason: str) -> str | None:
        """Store a bounded, self-contained recovery point inside the local database."""
        data_count = sum(
            self.conn.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0]
            for table in ("teachers", "classes", "assignments", "schedule_entries")
        )
        if data_count == 0:
            return None
        snapshot = {
            table: [dict(row) for row in self.conn.execute(f"SELECT * FROM {table}")]
            for table in self._RECOVERY_TABLES
        }
        point_id = f"recovery-{uuid.uuid4().hex[:12]}"
        created_at = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        summary = {
            "schoolName": self.get_setting("school_name", "未设置学校"),
            "termTitle": self.get_setting("term_title", "未设置学期"),
            "classes": len(snapshot["classes"]),
            "teachers": len(snapshot["teachers"]),
            "assignments": len(snapshot["assignments"]),
            "lessons": len(snapshot["schedule_entries"]),
        }
        with self.conn:
            self.conn.execute(
                "INSERT INTO recovery_points(id, reason, created_at, summary_json, snapshot_json) VALUES(?, ?, ?, ?, ?)",
                (
                    point_id,
                    reason,
                    created_at,
                    json.dumps(summary, ensure_ascii=False),
                    json.dumps(snapshot, ensure_ascii=False),
                ),
            )
            self.conn.execute(
                """
                DELETE FROM recovery_points
                WHERE id NOT IN (
                    SELECT id FROM recovery_points ORDER BY created_at DESC, rowid DESC LIMIT 8
                )
                """
            )
        return point_id

    def recovery_points(self, limit: int = 8) -> list[dict[str, Any]]:
        rows = self.conn.execute(
            "SELECT id, reason, created_at, summary_json FROM recovery_points ORDER BY created_at DESC, rowid DESC LIMIT ?",
            (max(1, min(int(limit), 20)),),
        )
        return [
            {
                "id": row["id"],
                "reason": row["reason"],
                "createdAt": row["created_at"],
                "summary": json.loads(row["summary_json"]),
            }
            for row in rows
        ]

    def restore_recovery_point(self, point_id: str) -> dict[str, Any]:
        row = self.conn.execute(
            "SELECT * FROM recovery_points WHERE id = ?", (point_id,)
        ).fetchone()
        if not row:
            raise ValueError("自动恢复点不存在或已被清理")
        target = json.loads(row["snapshot_json"])
        self.create_recovery_point(f"恢复“{row['reason']}”之前")
        delete_order = (
            "schedule_entries",
            "assignments",
            "grade_curriculum",
            "teachers",
            "classes",
            "resources",
            "rules",
            "settings",
        )
        insert_order = (
            "settings",
            "teachers",
            "classes",
            "resources",
            "grade_curriculum",
            "assignments",
            "schedule_entries",
            "rules",
        )
        with self.conn:
            for table in delete_order:
                self.conn.execute(f"DELETE FROM {table}")
            for table in insert_order:
                rows = target.get(table, [])
                if not rows:
                    continue
                columns = list(rows[0])
                placeholders = ", ".join("?" for _ in columns)
                self.conn.executemany(
                    f"INSERT INTO {table}({', '.join(columns)}) VALUES({placeholders})",
                    [[item.get(column) for column in columns] for item in rows],
                )
        self._ensure_defaults()
        self.add_operation("恢复自动保护点", f"已恢复：{row['reason']}（{row['created_at']}）", False, {})
        return self.bootstrap()

    def schedule_fingerprint(self) -> str:
        """Hash every input that makes a persisted optimization candidate safe to accept."""
        settings = {
            row["key"]: row["value"]
            for row in self.conn.execute(
                """
                SELECT key, value FROM settings
                WHERE key IN ('current_version', 'grade_periods', 'bell_schedule', 'core_subjects')
                ORDER BY key
                """
            )
        }
        tables = {}
        for table in ("teachers", "classes", "resources", "grade_curriculum", "assignments", "rules"):
            tables[table] = [dict(row) for row in self.conn.execute(f"SELECT * FROM {table} ORDER BY id")]
        current_version = settings.get("current_version", "empty")
        tables["schedule_entries"] = [
            dict(row)
            for row in self.conn.execute(
                "SELECT * FROM schedule_entries WHERE version_id = ? ORDER BY id", (current_version,)
            )
        ]
        serialized = json.dumps({"settings": settings, "tables": tables}, ensure_ascii=False, sort_keys=True)
        return hashlib.sha256(serialized.encode("utf-8")).hexdigest()

    def save_schedule_candidate(self, payload: dict[str, Any]) -> None:
        with self.conn:
            self.conn.execute("DELETE FROM schedule_candidates")
            self.conn.execute(
                """
                INSERT INTO schedule_candidates(id, created_at, source_fingerprint, payload_json)
                VALUES('pending', ?, ?, ?)
                """,
                (
                    datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
                    self.schedule_fingerprint(),
                    json.dumps(payload, ensure_ascii=False),
                ),
            )

    def clear_schedule_candidate(self) -> None:
        with self.conn:
            self.conn.execute("DELETE FROM schedule_candidates")

    def pending_schedule_candidate(self) -> dict[str, Any] | None:
        row = self.conn.execute(
            "SELECT source_fingerprint, payload_json FROM schedule_candidates WHERE id = 'pending'"
        ).fetchone()
        if not row:
            return None
        if row["source_fingerprint"] != self.schedule_fingerprint():
            self.clear_schedule_candidate()
            return None
        try:
            return json.loads(row["payload_json"])
        except (TypeError, json.JSONDecodeError):
            self.clear_schedule_candidate()
            return None

    def teachers(self) -> list[dict[str, Any]]:
        return [
            {
                "id": row["id"],
                "code": row["code"],
                "name": row["name"],
                "mainGrades": json.loads(row["main_grades"]),
                "mainClasses": json.loads(row["main_classes"]),
                "unavailable": json.loads(row["unavailable"]),
            }
            for row in self.conn.execute("SELECT * FROM teachers ORDER BY code")
        ]

    def update_teachers(self, items: list[dict[str, Any]]) -> dict[str, Any]:
        if not items:
            raise ValueError("没有需要保存的教师")
        existing = {row["id"]: dict(row) for row in self.conn.execute("SELECT * FROM teachers")}
        occupied_names = {row["name"] for row in existing.values()}
        schedule_affected = False
        normalized: list[tuple[str, str, str]] = []
        for index, item in enumerate(items, start=1):
            teacher_id = str(item.get("id", "")).strip()
            name = str(item.get("name", "")).strip()
            teacher = existing.get(teacher_id)
            if not teacher:
                raise ValueError(f"第 {index} 行教师不存在")
            if not name:
                raise ValueError(f"第 {index} 行教师姓名不能为空")
            if name != teacher["name"] and name in occupied_names:
                raise ValueError(f"第 {index} 行教师姓名“{name}”已存在")
            unavailable = item.get("unavailable")
            if unavailable is None:
                unavailable_json = teacher["unavailable"]
            else:
                if not isinstance(unavailable, list):
                    raise ValueError(f"第 {index} 行教师禁排时段格式错误")
                slots: list[dict[str, int]] = []
                for slot in unavailable:
                    day = int(slot.get("day", -1))
                    period = int(slot.get("period", 0))
                    if day not in range(5) or period not in range(1, self.max_periods() + 1):
                        raise ValueError(f"第 {index} 行包含超出当前作息的禁排时段")
                    slots.append({"day": day, "period": period})
                unavailable_json = json.dumps(slots, ensure_ascii=False)
                schedule_affected = schedule_affected or unavailable_json != teacher["unavailable"]
            occupied_names.discard(teacher["name"])
            occupied_names.add(name)
            normalized.append((name, unavailable_json, teacher_id))
        if schedule_affected and self.entries():
            self.create_recovery_point("修改教师禁排时段前")
        with self.conn:
            self.conn.executemany("UPDATE teachers SET name = ?, unavailable = ? WHERE id = ?", normalized)
            if schedule_affected:
                self._invalidate_schedule_after_plan_change()
        detail = f"已更新 {len(normalized)} 名教师资料"
        if schedule_affected:
            detail += "；禁排时段发生变化，原课表草稿已失效"
        self.add_operation("维护教师资料", detail, False, {})
        return self.bootstrap()

    def classes(self) -> list[dict[str, Any]]:
        return [
            {
                "id": row["id"],
                "code": row["code"],
                "name": row["name"],
                "grade": row["grade"],
                "headTeacher": row["head_teacher"],
                "classroom": row["classroom"],
                "unavailable": json.loads(row["unavailable"]),
            }
            for row in self.conn.execute("SELECT * FROM classes ORDER BY code")
        ]

    def grade_periods(self) -> list[dict[str, Any]]:
        """Return one explicit timetable boundary for every active grade.

        Grade names are opaque user data.  They are never parsed as a school
        stage or inferred from labels such as “一年级” or “高一”.
        """
        try:
            stored = json.loads(self.get_setting("grade_periods", "{}"))
        except (TypeError, ValueError, json.JSONDecodeError):
            stored = {}
        if not isinstance(stored, dict):
            stored = {}
        grades = [
            row[0]
            for row in self.conn.execute(
                "SELECT grade FROM classes GROUP BY grade ORDER BY MIN(code)"
            )
        ]
        result = []
        for grade in grades:
            item = stored.get(grade, {}) if isinstance(stored.get(grade, {}), dict) else {}
            morning = int(item.get("morning", 4))
            afternoon = int(item.get("afternoon", 3))
            result.append({
                "grade": grade,
                "morning": morning,
                "afternoon": afternoon,
                "total": morning + afternoon,
            })
        return result

    def bell_schedule(self) -> dict[str, Any]:
        try:
            stored = json.loads(self.get_setting("bell_schedule", "{}"))
        except (TypeError, ValueError, json.JSONDecodeError):
            stored = {}
        if not isinstance(stored, dict):
            stored = {}
        return self.normalize_bell_schedule({**DEFAULT_BELL_SCHEDULE, **stored})

    @staticmethod
    def normalize_bell_schedule(value: dict[str, Any] | None) -> dict[str, Any]:
        source = {**DEFAULT_BELL_SCHEDULE, **(value or {})}
        integer_fields = {
            "lessonMinutes": (20, 90, "每节课时长"),
        }
        normalized: dict[str, Any] = {}
        for field, (minimum, maximum, label) in integer_fields.items():
            try:
                number = int(source.get(field))
            except (TypeError, ValueError) as error:
                raise ValueError(f"{label}必须是整数") from error
            if number not in range(minimum, maximum + 1):
                raise ValueError(f"{label}必须在 {minimum}–{maximum} 分钟/节之间")
            normalized[field] = number
        for field, label in (
            ("morningFirstStart", "上午第一节正式开始时间"),
            ("afternoonFirstStart", "下午第一节正式开始时间"),
        ):
            text = str(source.get(field, "")).strip()
            try:
                datetime.strptime(text, "%H:%M")
            except ValueError as error:
                raise ValueError(f"{label}必须使用 HH:MM 格式") from error
            normalized[field] = text
        events = source.get("events", DEFAULT_BELL_SCHEDULE["events"])
        if not isinstance(events, list):
            raise ValueError("课前与课间安排格式无效")
        normalized_events: list[dict[str, Any]] = []
        seen: set[tuple[str, int, str]] = set()
        for index, item in enumerate(events, start=1):
            if not isinstance(item, dict):
                raise ValueError(f"第 {index} 条课前或课间安排格式无效")
            session = str(item.get("session", "")).strip()
            if session not in {"morning", "afternoon"}:
                raise ValueError(f"第 {index} 条安排必须选择上午或下午")
            try:
                before_period = int(item.get("beforePeriod", 0))
                duration_minutes = int(item.get("durationMinutes", 0))
            except (TypeError, ValueError) as error:
                raise ValueError(f"第 {index} 条安排的课节和时长必须是整数") from error
            if before_period not in range(1, 9):
                raise ValueError(f"第 {index} 条安排的关联课节必须在 1–8 节之间")
            if duration_minutes not in range(1, 121):
                raise ValueError(f"第 {index} 条安排的时长必须在 1–120 分钟之间")
            label = str(item.get("label", "") or "").strip()
            if not label:
                raise ValueError(f"第 {index} 条安排的名称或备注不能为空")
            if len(label) > 40:
                raise ValueError(f"第 {index} 条安排的名称或备注不能超过 40 个字符")
            key = (session, before_period, label)
            if key in seen:
                session_label = "上午" if session == "morning" else "下午"
                raise ValueError(f"{session_label}第{before_period}节前的“{label}”重复")
            seen.add(key)
            normalized_events.append({
                "session": session,
                "beforePeriod": before_period,
                "durationMinutes": duration_minutes,
                "label": label,
            })
        normalized["events"] = normalized_events
        return normalized

    @staticmethod
    def validate_bell_schedule_periods(config: dict[str, Any], max_morning: int, max_afternoon: int) -> None:
        if max_morning + max_afternoon == 0:
            return
        for item in config["events"]:
            count = max_morning if item["session"] == "morning" else max_afternoon
            label = "上午" if item["session"] == "morning" else "下午"
            if item["beforePeriod"] > count:
                raise ValueError(f"“{item['label']}”设置在{label}第{item['beforePeriod']}节前，但实际{label}最多只有{count}节")

        periods = {}
        for session, label, count, first in (
            ("morning", "上午", max_morning, "morningFirstStart"),
            ("afternoon", "下午", max_afternoon, "afternoonFirstStart"),
        ):
            if not count:
                continue
            start = datetime.strptime(config[first], "%H:%M")
            events = [event for event in config["events"] if event["session"] == session]
            before = start - timedelta(minutes=sum(event["durationMinutes"] for event in events if event["beforePeriod"] == 1))
            end = start + timedelta(minutes=count * config["lessonMinutes"] + sum(
                event["durationMinutes"] for event in events if event["beforePeriod"] > 1
            ))
            if before.date() != start.date() or end.date() != start.date():
                raise ValueError(f"{label}作息跨越午夜，请调整开始时间或课间时长")
            periods[session] = (before, end)
        if len(periods) == 2:
            morning_end = periods["morning"][1]
            afternoon_start = periods["afternoon"][0]
            if morning_end > afternoon_start:
                raise ValueError(
                    f"上午结束于 {morning_end:%H:%M}，与下午开始（含预备）{afternoon_start:%H:%M} 重叠"
                )

    def period_times(self) -> list[dict[str, Any]]:
        config = self.bell_schedule()
        result: list[dict[str, Any]] = []
        events: dict[tuple[str, int], list[dict[str, Any]]] = {}
        for item in config["events"]:
            events.setdefault((item["session"], item["beforePeriod"]), []).append(item)

        def append_session(session: str, start_text: str, count: int, period_offset: int) -> None:
            current = datetime.strptime(start_text, "%H:%M")
            for index in range(1, count + 1):
                period = period_offset + index
                period_events = events.get((session, index), [])
                event_minutes = sum(item["durationMinutes"] for item in period_events)
                before_start = None
                if event_minutes:
                    before_start = current - timedelta(minutes=event_minutes) if index == 1 else current
                if index > 1:
                    current += timedelta(minutes=event_minutes)
                lesson_end = current + timedelta(minutes=config["lessonMinutes"])
                before_label = ""
                if before_start is not None:
                    event_names = "、".join(item["label"] for item in period_events)
                    before_label = f"{event_names} {before_start.strftime('%H:%M')}–{current.strftime('%H:%M')}"
                result.append({
                    "period": period,
                    "session": session,
                    "sessionPeriod": index,
                    "start": current.strftime("%H:%M"),
                    "end": lesson_end.strftime("%H:%M"),
                    "label": f"{current.strftime('%H:%M')}–{lesson_end.strftime('%H:%M')}",
                    "beforeStart": before_start.strftime("%H:%M") if before_start else None,
                    "beforeLabel": before_label,
                })
                current = lesson_end

        morning_count = self.max_morning_periods()
        append_session("morning", config["morningFirstStart"], morning_count, 0)
        append_session("afternoon", config["afternoonFirstStart"], self.max_afternoon_periods(), morning_count)
        return result

    def periods_for_grade(self, grade: str) -> dict[str, int]:
        item = next((row for row in self.grade_periods() if row["grade"] == grade), None)
        if item:
            return {"morning": item["morning"], "afternoon": item["afternoon"], "total": item["total"]}
        return {"morning": 4, "afternoon": 3, "total": 7}

    def max_morning_periods(self) -> int:
        return max((item["morning"] for item in self.grade_periods()), default=4)

    def max_afternoon_periods(self) -> int:
        return max((item["afternoon"] for item in self.grade_periods()), default=3)

    def max_periods(self) -> int:
        return self.max_morning_periods() + self.max_afternoon_periods()

    def available_periods_for_grade(self, grade: str) -> list[int]:
        config = self.periods_for_grade(grade)
        afternoon_start = self.max_morning_periods() + 1
        return [
            *range(1, config["morning"] + 1),
            *range(afternoon_start, afternoon_start + config["afternoon"]),
        ]

    def unpopular_periods_for_grade(self, grade: str) -> set[int]:
        config = self.periods_for_grade(grade)
        periods = set()
        if config["morning"]:
            periods.add(config["morning"])
        if config["afternoon"]:
            periods.add(self.max_morning_periods() + config["afternoon"])
        return periods

    def upsert_classes(self, items: list[dict[str, Any]]) -> dict[str, Any]:
        if not items:
            raise ValueError("没有需要保存的班级")
        existing_rows = {row["id"]: dict(row) for row in self.conn.execute("SELECT * FROM classes")}
        existing_ids = set(existing_rows)
        incoming_ids = {str(item.get("id", "")).strip() for item in items if str(item.get("id", "")).strip() in existing_ids}
        occupied_codes = {
            row["code"] for row in self.conn.execute("SELECT id, code FROM classes") if row["id"] not in incoming_ids
        }
        normalized: list[tuple[str, str, str, str, str, str]] = []
        for index, item in enumerate(items, start=1):
            code = str(item.get("code", "")).strip()
            name = str(item.get("name", "")).strip()
            grade = str(item.get("grade", "")).strip()
            if not code or not name or not grade:
                raise ValueError(f"第 {index} 行年级、班级代码和班级名称不能为空")
            if code in occupied_codes:
                raise ValueError(f"第 {index} 行班级代码“{code}”重复")
            occupied_codes.add(code)
            class_id = str(item.get("id", "")).strip()
            if class_id not in existing_ids:
                class_id = f"class-{uuid.uuid4().hex[:12]}"
            else:
                previous = existing_rows[class_id]
                if previous["grade"] != grade:
                    linked = self.conn.execute("SELECT COUNT(*) FROM assignments WHERE class_id = ?", (class_id,)).fetchone()[0]
                    if linked:
                        raise ValueError(f"{previous['name']}已有教师任课，修改年级前请先删除对应任课")
            normalized.append((
                class_id,
                code,
                name,
                grade,
                str(item.get("headTeacher", "")).strip(),
                str(item.get("classroom", "")).strip(),
            ))
        with self.conn:
            self.conn.executemany(
                """
                INSERT INTO classes(id, code, name, grade, head_teacher, classroom)
                VALUES(?, ?, ?, ?, ?, ?)
                ON CONFLICT(id) DO UPDATE SET
                    code = excluded.code,
                    name = excluded.name,
                    grade = excluded.grade,
                    head_teacher = excluded.head_teacher,
                    classroom = excluded.classroom
                """,
                normalized,
            )
        self.add_operation("维护年级班级", f"已保存 {len(normalized)} 个班级；未改变任课关系，现有课表已保留", False, {})
        return self.bootstrap()

    def delete_class(self, class_id: str) -> dict[str, Any]:
        row = self.conn.execute("SELECT id, name FROM classes WHERE id = ?", (class_id,)).fetchone()
        if not row:
            raise ValueError("班级不存在或已被删除")
        linked = self.conn.execute("SELECT COUNT(*) FROM assignments WHERE class_id = ?", (class_id,)).fetchone()[0]
        if linked:
            raise ValueError(f"{row['name']}已有 {linked} 条教师任课，请先删除对应任课")
        with self.conn:
            self.conn.execute("DELETE FROM classes WHERE id = ?", (class_id,))
        self.add_operation("删除班级", f"已删除尚未设置任课的 {row['name']}；现有课表已保留", False, {})
        return self.bootstrap()

    def resources(self) -> list[dict[str, Any]]:
        return [
            {
                "id": row["id"],
                "code": row["code"],
                "name": row["name"],
                "type": row["type"],
                "capacity": row["capacity"],
                "unavailable": json.loads(row["unavailable"]),
            }
            for row in self.conn.execute("SELECT * FROM resources ORDER BY type, code")
        ]

    def assignments(self) -> list[dict[str, Any]]:
        rows = self.conn.execute(
            """
            SELECT a.*, c.name class_name, c.grade, t.name teacher_name,
                   r.name resource_name
            FROM assignments a
            JOIN classes c ON c.id = a.class_id
            JOIN teachers t ON t.id = a.teacher_id
            LEFT JOIN resources r ON r.id = a.resource_id
            ORDER BY c.code, a.subject, t.code
            """
        )
        return [
            {
                "id": row["id"],
                "classId": row["class_id"],
                "className": row["class_name"],
                "grade": row["grade"],
                "subject": row["subject"],
                "teacherId": row["teacher_id"],
                "teacherName": row["teacher_name"],
                "weeklyHours": row["weekly_hours"],
                "resourceId": row["resource_id"],
                "resourceName": row["resource_name"],
            }
            for row in rows
        ]

    def curriculum(self) -> list[dict[str, Any]]:
        return [
            {
                "id": row["id"],
                "grade": row["grade"],
                "subject": row["subject"],
                "weeklyHours": row["weekly_hours"],
            }
            for row in self.conn.execute(
                "SELECT * FROM grade_curriculum ORDER BY grade, subject"
            )
        ]

    def upsert_curriculum(self, items: list[dict[str, Any]]) -> dict[str, Any]:
        if not items:
            raise ValueError("没有需要保存的年级课程")
        grades = {row[0] for row in self.conn.execute("SELECT DISTINCT grade FROM classes")}
        existing_rows = {row["id"]: dict(row) for row in self.conn.execute("SELECT * FROM grade_curriculum")}
        existing_ids = set(existing_rows)
        incoming_ids = {str(item.get("id", "")).strip() for item in items if str(item.get("id", "")).strip() in existing_ids}
        occupied = {
            (row["grade"], row["subject"].strip())
            for row in self.conn.execute("SELECT id, grade, subject FROM grade_curriculum")
            if row["id"] not in incoming_ids
        }
        normalized: list[tuple[str, str, str, int]] = []
        schedule_affected = False
        for index, item in enumerate(items, start=1):
            grade = str(item.get("grade", "")).strip()
            subject = str(item.get("subject", "")).strip()
            try:
                weekly_hours = int(item.get("weeklyHours", 0))
            except (TypeError, ValueError) as error:
                raise ValueError(f"第 {index} 行每周课时必须是整数") from error
            if grade not in grades:
                raise ValueError(f"第 {index} 行年级“{grade or '空'}”尚未建立班级")
            if not subject:
                raise ValueError(f"第 {index} 行科目不能为空")
            if weekly_hours not in range(1, 21):
                raise ValueError(f"第 {index} 行每周课时必须在 1–20 之间")
            key = (grade, subject)
            if key in occupied:
                raise ValueError(f"第 {index} 行与现有的年级科目重复")
            occupied.add(key)
            curriculum_id = str(item.get("id", "")).strip()
            if curriculum_id not in existing_ids:
                curriculum_id = f"curriculum-{uuid.uuid4().hex[:12]}"
            else:
                previous = existing_rows[curriculum_id]
                previous_linked = self.conn.execute(
                    """
                    SELECT COUNT(*) FROM assignments
                    WHERE subject = ? AND class_id IN (SELECT id FROM classes WHERE grade = ?)
                    """,
                    (previous["subject"], previous["grade"]),
                ).fetchone()[0]
                if previous_linked and (previous["grade"] != grade or previous["subject"] != subject):
                    raise ValueError(f"{previous['grade']}{previous['subject']}已有教师任课，只能修改周课时；如需改科目请先删除对应任课")
                if previous_linked and int(previous["weekly_hours"]) != weekly_hours:
                    schedule_affected = True
            normalized.append((curriculum_id, grade, subject, weekly_hours))

        if schedule_affected and self.entries():
            self.create_recovery_point("修改年级课程课时前")
        with self.conn:
            self.conn.executemany(
                """
                INSERT INTO grade_curriculum(id, grade, subject, weekly_hours)
                VALUES(?, ?, ?, ?)
                ON CONFLICT(id) DO UPDATE SET
                    grade = excluded.grade,
                    subject = excluded.subject,
                    weekly_hours = excluded.weekly_hours
                """,
                normalized,
            )
            for _, grade, subject, weekly_hours in normalized:
                self.conn.execute(
                    """
                    UPDATE assignments SET weekly_hours = ?
                    WHERE subject = ? AND class_id IN (SELECT id FROM classes WHERE grade = ?)
                    """,
                    (weekly_hours, subject, grade),
                )
            if schedule_affected:
                self._invalidate_schedule_after_plan_change()
        detail = f"已保存 {len(normalized)} 条年级课程，相关任课课时已同步"
        if schedule_affected:
            detail += "；课时发生变化，原课表草稿已失效"
        else:
            detail += "；未影响现有任课，课表已保留"
        self.add_operation("维护年级课程", detail, False, {})
        return self.bootstrap()

    def delete_curriculum(self, curriculum_id: str) -> dict[str, Any]:
        row = self.conn.execute("SELECT * FROM grade_curriculum WHERE id = ?", (curriculum_id,)).fetchone()
        if not row:
            raise ValueError("年级课程不存在或已被删除")
        linked = self.conn.execute(
            """
            SELECT COUNT(*) FROM assignments
            WHERE subject = ? AND class_id IN (SELECT id FROM classes WHERE grade = ?)
            """,
            (row["subject"], row["grade"]),
        ).fetchone()[0]
        if linked:
            raise ValueError(f"{row['grade']}{row['subject']}已有 {linked} 条教师任课，请先删除对应任课")
        with self.conn:
            self.conn.execute("DELETE FROM grade_curriculum WHERE id = ?", (curriculum_id,))
        self.add_operation("删除年级课程", f"已删除尚未设置任课的 {row['grade']} {row['subject']}；现有课表已保留", False, {})
        return self.bootstrap()

    def update_workflow_mode(self, mode: str) -> dict[str, Any]:
        if mode not in {"classic", "modern"}:
            raise ValueError("工作模式必须是经典流程或现代工作台")
        with self.conn:
            self.set_setting("workflow_mode", mode)
        return self.bootstrap()

    def upsert_assignments(self, items: list[dict[str, Any]]) -> dict[str, Any]:
        if not items:
            raise ValueError("没有需要保存的任课安排")
        class_ids = {row[0] for row in self.conn.execute("SELECT id FROM classes")}
        teacher_ids = {row[0] for row in self.conn.execute("SELECT id FROM teachers")}
        resource_ids = {row[0] for row in self.conn.execute("SELECT id FROM resources")}
        existing_ids = {row[0] for row in self.conn.execute("SELECT id FROM assignments")}
        incoming_ids = {str(item.get("id", "")).strip() for item in items if str(item.get("id", "")).strip() in existing_ids}
        occupied = {
            (row["class_id"], row["subject"].strip())
            for row in self.conn.execute("SELECT id, class_id, subject FROM assignments")
            if row["id"] not in incoming_ids
        }
        normalized: list[tuple[str, str, str, str, int, str | None]] = []
        for index, item in enumerate(items, start=1):
            class_id = str(item.get("classId", "")).strip()
            teacher_id = str(item.get("teacherId", "")).strip()
            subject = str(item.get("subject", "")).strip()
            resource_id = str(item.get("resourceId", "")).strip() or None
            try:
                weekly_hours = int(item.get("weeklyHours", 0))
            except (TypeError, ValueError) as error:
                raise ValueError(f"第 {index} 行每周课时必须是整数") from error
            if class_id not in class_ids:
                raise ValueError(f"第 {index} 行班级不存在")
            if teacher_id not in teacher_ids:
                raise ValueError(f"第 {index} 行教师不存在")
            if resource_id and resource_id not in resource_ids:
                raise ValueError(f"第 {index} 行教室或场地不存在")
            if not subject:
                raise ValueError(f"第 {index} 行科目不能为空")
            if weekly_hours not in range(1, 21):
                raise ValueError(f"第 {index} 行每周课时必须在 1–20 之间")
            key = (class_id, subject)
            if key in occupied:
                raise ValueError(f"第 {index} 行与现有的班级科目重复")
            occupied.add(key)
            assignment_id = str(item.get("id", "")).strip()
            if assignment_id not in existing_ids:
                assignment_id = f"assignment-{uuid.uuid4().hex[:12]}"
            normalized.append((assignment_id, class_id, subject, teacher_id, weekly_hours, resource_id))

        if self.entries():
            self.create_recovery_point("修改任课安排前")
        with self.conn:
            self.conn.executemany(
                """
                INSERT INTO assignments(id, class_id, subject, teacher_id, weekly_hours, resource_id)
                VALUES(?, ?, ?, ?, ?, ?)
                ON CONFLICT(id) DO UPDATE SET
                    class_id = excluded.class_id,
                    subject = excluded.subject,
                    teacher_id = excluded.teacher_id,
                    weekly_hours = excluded.weekly_hours,
                    resource_id = excluded.resource_id
                """,
                normalized,
            )
            self._invalidate_schedule_after_plan_change()
        self.add_operation("维护教学计划", f"已保存 {len(normalized)} 条任课安排，原课表草稿已失效", False, {})
        return self.bootstrap()

    def upsert_teaching_plan(self, items: list[dict[str, Any]]) -> dict[str, Any]:
        """Save teacher/class/subject relationships and derive hours from curriculum."""
        if not items:
            raise ValueError("没有需要保存的教师任课")
        classes = {row["id"]: dict(row) for row in self.conn.execute("SELECT id, code, name, grade FROM classes")}
        resources = {row[0] for row in self.conn.execute("SELECT id FROM resources")}
        curriculum = {
            (row["grade"], row["subject"]): int(row["weekly_hours"])
            for row in self.conn.execute("SELECT grade, subject, weekly_hours FROM grade_curriculum")
        }
        teachers_by_code = {row["code"]: dict(row) for row in self.conn.execute("SELECT * FROM teachers")}
        existing_assignment_ids = {row[0] for row in self.conn.execute("SELECT id FROM assignments")}
        incoming_ids = {str(item.get("id", "")).strip() for item in items if str(item.get("id", "")).strip() in existing_assignment_ids}
        occupied = {
            (row["class_id"], row["subject"].strip())
            for row in self.conn.execute("SELECT id, class_id, subject FROM assignments")
            if row["id"] not in incoming_ids
        }
        prepared_teachers: dict[str, tuple[str, str]] = {}
        prepared_assignments: list[tuple[str, str, str, str, int, str | None]] = []
        for index, item in enumerate(items, start=1):
            class_id = str(item.get("classId", "")).strip()
            subject = str(item.get("subject", "")).strip()
            teacher_code = str(item.get("teacherCode", "")).strip()
            teacher_name = str(item.get("teacherName", "")).strip()
            resource_id = str(item.get("resourceId", "")).strip() or None
            class_item = classes.get(class_id)
            if not class_item:
                raise ValueError(f"第 {index} 行班级不存在")
            if not teacher_code or not teacher_name:
                raise ValueError(f"第 {index} 行教师代码和姓名不能为空")
            if not subject:
                raise ValueError(f"第 {index} 行科目不能为空")
            if resource_id and resource_id not in resources:
                raise ValueError(f"第 {index} 行教室或场地不存在")
            curriculum_key = (class_item["grade"], subject)
            if curriculum_key not in curriculum:
                raise ValueError(f"第 {index} 行{class_item['grade']}{subject}尚未设置每周课时")
            if teacher_code in prepared_teachers and prepared_teachers[teacher_code][1] != teacher_name:
                raise ValueError(f"第 {index} 行教师代码“{teacher_code}”对应了不同姓名")
            stored_teacher = teachers_by_code.get(teacher_code)
            if stored_teacher and stored_teacher["name"] != teacher_name:
                raise ValueError(f"第 {index} 行教师代码“{teacher_code}”与现有姓名不一致")
            teacher_id = stored_teacher["id"] if stored_teacher else prepared_teachers.get(teacher_code, (f"teacher-{uuid.uuid4().hex[:12]}", teacher_name))[0]
            prepared_teachers[teacher_code] = (teacher_id, teacher_name)
            key = (class_id, subject)
            if key in occupied:
                raise ValueError(f"第 {index} 行与现有的班级科目任课重复")
            occupied.add(key)
            assignment_id = str(item.get("id", "")).strip()
            if assignment_id not in existing_assignment_ids:
                assignment_id = f"assignment-{uuid.uuid4().hex[:12]}"
            prepared_assignments.append((
                assignment_id,
                class_id,
                subject,
                teacher_id,
                curriculum[curriculum_key],
                resource_id,
            ))

        if self.entries():
            self.create_recovery_point("修改教师任课前")
        with self.conn:
            self.conn.executemany(
                """
                INSERT INTO teachers(id, code, name, main_grades, main_classes)
                VALUES(?, ?, ?, '[]', '[]')
                ON CONFLICT(code) DO UPDATE SET name = excluded.name
                """,
                [(teacher_id, code, name) for code, (teacher_id, name) in prepared_teachers.items()],
            )
            self.conn.executemany(
                """
                INSERT INTO assignments(id, class_id, subject, teacher_id, weekly_hours, resource_id)
                VALUES(?, ?, ?, ?, ?, ?)
                ON CONFLICT(id) DO UPDATE SET
                    class_id = excluded.class_id,
                    subject = excluded.subject,
                    teacher_id = excluded.teacher_id,
                    weekly_hours = excluded.weekly_hours,
                    resource_id = excluded.resource_id
                """,
                prepared_assignments,
            )
            self._refresh_teacher_scopes()
            self._invalidate_schedule_after_plan_change()
        self.add_operation("维护教师任课", f"已保存 {len(prepared_assignments)} 条任课，周课时按年级课程自动带入", False, {})
        return self.bootstrap()

    def _refresh_teacher_scopes(self) -> None:
        for teacher in self.conn.execute("SELECT id FROM teachers"):
            rows = self.conn.execute(
                """
                SELECT DISTINCT c.grade, c.name
                FROM assignments a JOIN classes c ON c.id = a.class_id
                WHERE a.teacher_id = ? ORDER BY c.grade, c.name
                """,
                (teacher["id"],),
            ).fetchall()
            grades = list(dict.fromkeys(row["grade"] for row in rows))
            classes = list(dict.fromkeys(row["name"] for row in rows))
            self.conn.execute(
                "UPDATE teachers SET main_grades = ?, main_classes = ? WHERE id = ?",
                (json.dumps(grades, ensure_ascii=False), json.dumps(classes, ensure_ascii=False), teacher["id"]),
            )

    def delete_assignment(self, assignment_id: str) -> dict[str, Any]:
        row = self.conn.execute(
            """
            SELECT a.id, a.subject, c.name class_name
            FROM assignments a JOIN classes c ON c.id = a.class_id
            WHERE a.id = ?
            """,
            (assignment_id,),
        ).fetchone()
        if not row:
            raise ValueError("任课安排不存在或已被删除")
        if self.entries():
            self.create_recovery_point("删除任课安排前")
        with self.conn:
            self.conn.execute("DELETE FROM assignments WHERE id = ?", (assignment_id,))
            self._refresh_teacher_scopes()
            self._invalidate_schedule_after_plan_change()
        self.add_operation("删除任课安排", f"已删除 {row['class_name']} {row['subject']}，原课表草稿已失效", False, {})
        return self.bootstrap()

    def _invalidate_schedule_after_plan_change(self) -> None:
        self.conn.execute("DELETE FROM schedule_entries")
        self.set_setting("current_version", "empty")
        self.set_setting("status", "数据已更新 · 待重新排课")
        self.set_setting("last_solved_at", "—")

    def entries(self) -> list[dict[str, Any]]:
        version = self.get_setting("current_version", "empty")
        rows = self.conn.execute(
            """
            SELECT e.*, t.name teacher_name, c.name class_name, c.grade,
                   r.name resource_name
            FROM schedule_entries e
            JOIN teachers t ON t.id = e.teacher_id
            JOIN classes c ON c.id = e.class_id
            LEFT JOIN resources r ON r.id = e.resource_id
            WHERE e.version_id = ?
            ORDER BY e.day, e.period, c.code
            """,
            (version,),
        )
        return [
            {
                "id": row["id"],
                "day": row["day"],
                "period": row["period"],
                "subject": row["subject"],
                "teacherId": row["teacher_id"],
                "teacherName": row["teacher_name"],
                "classId": row["class_id"],
                "className": row["class_name"],
                "grade": row["grade"],
                "resourceId": row["resource_id"],
                "resourceName": row["resource_name"],
            }
            for row in rows
        ]

    def rules(self) -> list[dict[str, Any]]:
        return [
            {
                "id": row["id"],
                "label": row["label"],
                "description": row["description"],
                "enabled": bool(row["enabled"]),
                "hard": bool(row["hard"]),
                "weight": row["weight"],
            }
            for row in self.conn.execute("SELECT * FROM rules ORDER BY hard DESC, rowid")
        ]

    def update_rules(self, rules: list[dict[str, Any]], core_subjects: list[str] | None = None) -> list[dict[str, Any]]:
        with self.conn:
            for rule in rules:
                self.conn.execute(
                    "UPDATE rules SET enabled = ?, weight = ? WHERE id = ?",
                    (int(rule["enabled"]), rule["weight"], rule["id"]),
                )
            if core_subjects is not None:
                cleaned = list(dict.fromkeys(str(item).strip() for item in core_subjects if str(item).strip()))
                self.set_setting("core_subjects", json.dumps(cleaned, ensure_ascii=False))
        self.add_operation("修改规则", "已保存排课规则优先级", False, {})
        return self.rules()

    def update_settings(self, settings: dict[str, Any]) -> dict[str, Any]:
        school_name = str(settings.get("schoolName", "")).strip()
        term_title = str(settings.get("termTitle", "")).strip()
        schedule_title = str(settings.get("scheduleTitle", self.get_setting("schedule_title", "课程表"))).strip()
        if not school_name or not term_title or not schedule_title:
            raise ValueError("学校名称、课表抬头名称和学期不能为空")
        active_grades = {row[0] for row in self.conn.execute("SELECT DISTINCT grade FROM classes")}
        incoming = settings.get("gradePeriods")
        if incoming is None:
            incoming = self.grade_periods()
        if not isinstance(incoming, list):
            raise ValueError("年级作息格式无效")
        normalized: dict[str, dict[str, int]] = {}
        for index, item in enumerate(incoming, start=1):
            if not isinstance(item, dict):
                raise ValueError(f"第 {index} 行年级作息格式无效")
            grade = str(item.get("grade", "")).strip()
            if not grade:
                raise ValueError(f"第 {index} 行年级不能为空")
            if grade in normalized:
                raise ValueError(f"年级“{grade}”的作息重复")
            try:
                morning = int(item.get("morning", -1))
                afternoon = int(item.get("afternoon", -1))
            except (TypeError, ValueError) as error:
                raise ValueError(f"{grade}的上午和下午节数必须是整数") from error
            if morning not in range(0, 9) or afternoon not in range(0, 9):
                raise ValueError(f"{grade}的上午、下午正课节数必须分别在 0–8 节之间")
            if morning + afternoon not in range(1, 13):
                raise ValueError(f"{grade}的每日正课总节数必须在 1–12 节之间")
            normalized[grade] = {"morning": morning, "afternoon": afternoon}
        missing = sorted(active_grades - set(normalized))
        extra = sorted(set(normalized) - active_grades)
        if missing:
            raise ValueError("以下年级尚未设置作息：" + "、".join(missing))
        if extra:
            raise ValueError("年级作息中存在尚未建立班级的年级：" + "、".join(extra))
        incoming_bell_schedule = settings.get("bellSchedule")
        bell_schedule = self.normalize_bell_schedule(incoming_bell_schedule or self.bell_schedule())
        max_morning = max((item["morning"] for item in normalized.values()), default=0)
        max_afternoon = max((item["afternoon"] for item in normalized.values()), default=0)
        if incoming_bell_schedule is None:
            bell_schedule["events"] = [
                item for item in bell_schedule["events"]
                if item["beforePeriod"] <= (max_morning if item["session"] == "morning" else max_afternoon)
            ]
        self.validate_bell_schedule_periods(
            bell_schedule,
            max_morning,
            max_afternoon,
        )
        previous = {
            item["grade"]: {"morning": item["morning"], "afternoon": item["afternoon"]}
            for item in self.grade_periods()
        }
        schedule_boundary_changed = normalized != previous
        if schedule_boundary_changed and self.entries():
            self.create_recovery_point("修改逐年级作息前")
        with self.conn:
            self.set_setting("school_name", school_name)
            self.set_setting("term_title", term_title)
            self.set_setting("schedule_title", schedule_title)
            self.set_setting("bell_schedule", json.dumps(bell_schedule, ensure_ascii=False))
            self.set_setting("grade_periods", json.dumps(normalized, ensure_ascii=False))
            # Changing only the school or term title must not discard a usable
            # timetable. A period-boundary change can make existing slots
            # invalid, so only that change invalidates the current draft.
            if schedule_boundary_changed:
                self._invalidate_schedule_after_plan_change()
        self.add_operation(
            "修改设置",
            "已保存逐年级作息：" + ("，".join(
                f"{grade} {item['morning']}+{item['afternoon']}"
                for grade, item in normalized.items()
            ) or "当前没有年级"),
            False,
            {},
        )
        return self.bootstrap()

    def templates(self) -> list[dict[str, Any]]:
        return [
            {
                "id": row["id"],
                "name": row["name"],
                "exportType": row["export_type"],
                "fileName": row["file_name"],
                "active": bool(row["active"]),
                "createdAt": row["created_at"],
                "mapping": json.loads(row["mapping_json"]),
            }
            for row in self.conn.execute("SELECT * FROM export_templates ORDER BY created_at DESC")
        ]

    def operations(self, limit: int = 50) -> list[dict[str, Any]]:
        rows = self.conn.execute(
            "SELECT * FROM operations ORDER BY created_at DESC, rowid DESC LIMIT ?", (limit,)
        )
        return [
            {
                "id": row["id"],
                "action": row["action"],
                "detail": row["detail"],
                "createdAt": row["created_at"],
                "undoable": bool(row["undoable"] and not row["undone"]),
            }
            for row in rows
        ]

    def quality(self, entries: list[dict[str, Any]] | None = None) -> dict[str, Any]:
        data = entries if entries is not None else self.entries()
        hard_conflicts = 0
        if data:
            try:
                self.validate_bell_schedule_periods(self.bell_schedule(), self.max_morning_periods(), self.max_afternoon_periods())
            except ValueError:
                hard_conflicts += 1
        seen_class: set[tuple[str, int, int]] = set()
        seen_teacher: set[tuple[str, int, int]] = set()
        seen_resource: set[tuple[str, int, int]] = set()
        daily: dict[tuple[str, int], int] = {}
        core_total = 0
        core_morning = 0
        unpopular: dict[str, int] = {}
        teacher_slots: dict[tuple[str, int], list[int]] = {}
        subject_days: dict[tuple[str, str], list[int]] = {}
        teacher_unavailable = {
            row["id"]: {(int(item["day"]), int(item["period"])) for item in json.loads(row["unavailable"])}
            for row in self.conn.execute("SELECT id, unavailable FROM teachers")
        }
        class_unavailable = {
            row["id"]: {(int(item["day"]), int(item["period"])) for item in json.loads(row["unavailable"])}
            for row in self.conn.execute("SELECT id, unavailable FROM classes")
        }
        resource_unavailable = {
            row["id"]: {(int(item["day"]), int(item["period"])) for item in json.loads(row["unavailable"])}
            for row in self.conn.execute("SELECT id, unavailable FROM resources")
        }
        core_subjects = set(json.loads(self.get_setting("core_subjects", '["语文", "数学", "英语"]')))
        teacher_names = {row["id"]: row["name"] for row in self.conn.execute("SELECT id, name FROM teachers")}
        class_grades = {row["id"]: row["grade"] for row in self.conn.execute("SELECT id, grade FROM classes")}
        grade_periods = {item["grade"]: item for item in self.grade_periods()}
        available = {grade: set(self.available_periods_for_grade(grade)) for grade in grade_periods}
        unpopular_by_grade = {grade: self.unpopular_periods_for_grade(grade) for grade in grade_periods}
        for entry in data:
            for seen, value in (
                (seen_class, entry["classId"]),
                (seen_teacher, entry["teacherId"]),
                (seen_resource, entry.get("resourceId")),
            ):
                if not value:
                    continue
                key = (value, entry["day"], entry["period"])
                if key in seen:
                    hard_conflicts += 1
                seen.add(key)
            daily_key = (entry["teacherId"], entry["day"])
            daily[daily_key] = daily.get(daily_key, 0) + 1
            teacher_slots.setdefault(daily_key, []).append(entry["period"])
            subject_days.setdefault((entry["classId"], entry["subject"]), []).append(entry["day"])
            if entry["subject"] in core_subjects:
                core_total += 1
                config = grade_periods.get(class_grades.get(entry["classId"], ""), {"morning": 4, "total": 7})
                morning_periods = config["morning"]
                if entry["period"] <= morning_periods:
                    core_morning += 1
            entry_grade = class_grades.get(entry["classId"], "")
            config = grade_periods.get(entry_grade, {"morning": 4, "total": 7})
            morning_periods = config["morning"]
            if entry["period"] in unpopular_by_grade.get(entry_grade, ()):
                unpopular[entry["teacherId"]] = unpopular.get(entry["teacherId"], 0) + 1
            slot = (entry["day"], entry["period"])
            if slot in teacher_unavailable.get(entry["teacherId"], set()):
                hard_conflicts += 1
            if slot in class_unavailable.get(entry["classId"], set()):
                hard_conflicts += 1
            if entry.get("resourceId") and slot in resource_unavailable.get(entry["resourceId"], set()):
                hard_conflicts += 1
            if entry["period"] not in available.get(entry_grade, ()):
                hard_conflicts += 1
        hard_conflicts += sum(max(0, count - 3) for count in daily.values())
        morning_rate = round(core_morning / core_total * 100) if core_total else 100
        weekly_load = {
            row["teacher_id"]: int(row["hours"])
            for row in self.conn.execute("SELECT teacher_id, SUM(weekly_hours) hours FROM assignments GROUP BY teacher_id")
        }
        bad_rates = [unpopular.get(teacher_id, 0) / hours for teacher_id, hours in weekly_load.items() if hours]
        unpopular_score = max(0, round(100 - ((max(bad_rates) - min(bad_rates)) * 100))) if bad_rates else 100
        daily_deviations = []
        for teacher_id, hours in weekly_load.items():
            target = hours / 5
            daily_deviations.extend(abs(daily.get((teacher_id, day), 0) - target) for day in range(5))
        average_deviation = sum(daily_deviations) / len(daily_deviations) if daily_deviations else 0
        daily_score = max(0, round(100 - average_deviation * 28))
        teacher_balance = round(unpopular_score * 0.55 + daily_score * 0.45)
        duplicate_subject_days = sum(len(days) - len(set(days)) for days in subject_days.values())
        subject_total = sum(len(days) for days in subject_days.values()) or 1
        subject_spread_score = max(0, round(100 - duplicate_subject_days / subject_total * 100))
        soft_score = max(0, round(morning_rate * 0.45 + teacher_balance * 0.4 + subject_spread_score * 0.15))
        warnings = []
        if morning_rate < 100:
            warnings.append({
                "id": "w-core",
                "kind": "core-morning",
                "title": "主科上午比例可优化",
                "detail": f"当前 {morning_rate}%，建议继续优化",
            })
        if weekly_load:
            worst_teacher = max(weekly_load, key=lambda teacher_id: unpopular.get(teacher_id, 0) / max(1, weekly_load[teacher_id]))
            worst_bad = unpopular.get(worst_teacher, 0)
            if worst_bad:
                warnings.append({
                    "id": "w-unpopular",
                    "kind": "teacher-unpopular",
                    "teacherId": worst_teacher,
                    "title": f"{teacher_names.get(worst_teacher, worst_teacher)}不利时段偏多",
                    "detail": f"上午末节或当日末节共 {worst_bad} 节，建议继续均衡",
                })
        consecutive = next(
            ((teacher_id, day) for (teacher_id, day), periods in teacher_slots.items() if any({p, p + 1, p + 2}.issubset(set(periods)) for p in range(1, 6))),
            None,
        )
        if consecutive:
            teacher_id, day = consecutive
            warnings.append({
                "id": "w-consecutive",
                "kind": "teacher-consecutive",
                "teacherId": teacher_id,
                "day": day,
                "title": f"{teacher_names.get(teacher_id, teacher_id)}{DAYS[day]}连续3节",
                "detail": "建议通过合法调课分散日内负荷",
            })
        assignment_total = self.conn.execute("SELECT COALESCE(SUM(weekly_hours), 0) FROM assignments").fetchone()[0]
        return {
            "hardConflicts": hard_conflicts,
            "softScore": soft_score,
            "morningCoreRate": morning_rate,
            "teacherBalance": teacher_balance,
            "scheduled": len(data),
            "total": int(assignment_total),
            "warnings": warnings[:3],
        }

    def bootstrap(self) -> dict[str, Any]:
        return {
            "schoolName": self.get_setting("school_name", "未设置学校"),
            "termTitle": self.get_setting("term_title", "未设置学期"),
            "scheduleTitle": self.get_setting("schedule_title", "课程表"),
            "status": self.get_setting("status", "等待导入数据"),
            "teachers": self.teachers(),
            "classes": self.classes(),
            "resources": self.resources(),
            "gradeCurriculum": self.curriculum(),
            "assignments": self.assignments(),
            "entries": self.entries(),
            "rules": self.rules(),
            "quality": self.quality(),
            "templates": self.templates(),
            "operations": self.operations(),
            "recoveryPoints": self.recovery_points(),
            "pendingCandidate": self.pending_schedule_candidate(),
            "coreSubjects": json.loads(self.get_setting("core_subjects", '["语文", "数学", "英语"]')),
            "periodConfig": {
                "byGrade": self.grade_periods(),
                "maxPeriods": self.max_periods(),
                "maxMorning": self.max_morning_periods(),
                "maxAfternoon": self.max_afternoon_periods(),
                "times": self.period_times(),
            },
            "bellSchedule": self.bell_schedule(),
            "lastSolvedAt": self.get_setting("last_solved_at", "—"),
            "workflowMode": self.get_setting("workflow_mode", "classic"),
            "subjects": [
                row[0]
                for row in self.conn.execute(
                    "SELECT subject FROM grade_curriculum UNION SELECT subject FROM assignments ORDER BY subject"
                )
            ],
        }

    def replace_schedule(self, entries: list[dict[str, Any]], detail: str = "自动排课已生成新草稿") -> None:
        if self.entries():
            self.create_recovery_point("重新自动排课前")
        version_id = f"version-{uuid.uuid4().hex[:10]}"
        with self.conn:
            self.conn.execute("DELETE FROM schedule_candidates")
            for entry in entries:
                self.conn.execute(
                    """
                    INSERT INTO schedule_entries(id, version_id, day, period, subject, teacher_id, class_id, resource_id)
                    VALUES(?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        entry.get("id", uuid.uuid4().hex),
                        version_id,
                        entry["day"],
                        entry["period"],
                        entry["subject"],
                        entry["teacherId"],
                        entry["classId"],
                        entry.get("resourceId"),
                    ),
                )
            self.set_setting("current_version", version_id)
            self.set_setting("status", "草稿 · 已保存")
            self.set_setting("last_solved_at", datetime.now().strftime("%Y-%m-%d %H:%M:%S"))
        self.add_operation("自动排课", detail, False, {})

    def _entry(self, entry_id: str) -> dict[str, Any] | None:
        return next((entry for entry in self.entries() if entry["id"] == entry_id), None)

    def swap_preview(
        self, source_id: str, target_id: str | None, target_day: int | None, target_period: int | None
    ) -> dict[str, Any]:
        source = self._entry(source_id)
        target = self._entry(target_id) if target_id else None
        if not source:
            raise ValueError("源课程不存在或已被修改")
        if target_id and not target:
            raise ValueError("目标课程不存在或已被修改")
        destination_day = target["day"] if target else target_day
        destination_period = target["period"] if target else target_period
        if destination_day is None or destination_period is None:
            raise ValueError("请选择目标课程或空课节")
        if destination_day not in range(5):
            raise ValueError("请选择周一至周五的课节")
        if (destination_day, destination_period) == (source["day"], source["period"]):
            raise ValueError("请选择与原课程不同的课节")

        simulated = [dict(entry) for entry in self.entries()]
        for entry in simulated:
            if entry["id"] == source_id:
                entry["day"], entry["period"] = destination_day, destination_period
            elif target and entry["id"] == target_id:
                entry["day"], entry["period"] = source["day"], source["period"]
        before_quality = self.quality()
        after_quality = self.quality(simulated)
        valid = after_quality["hardConflicts"] == 0
        reasons = [] if valid else ["交换后会产生教师、班级或场地硬冲突"]
        impact_labels = [
            f"{source['className']}班级课表",
            f"{source['teacherName']}个人课表",
        ]
        if target:
            impact_labels.extend([
                f"{target['className']}班级课表",
                f"{target['teacherName']}个人课表",
            ])
        if source.get("resourceName"):
            impact_labels.append(f"{source['resourceName']}占用表")
        if target and target.get("resourceName"):
            impact_labels.append(f"{target['resourceName']}占用表")
        unique_impacts = list(dict.fromkeys(impact_labels))
        return {
            "source": source,
            "target": target,
            "targetDay": destination_day,
            "targetPeriod": destination_period,
            "valid": valid,
            "reasons": reasons,
            "impacts": [
                {"label": label, "status": "ok" if valid else "warning", "detail": "无冲突" if valid else "需重新选择"}
                for label in unique_impacts
            ],
            "qualityDelta": [
                {"label": "硬冲突", "before": str(before_quality["hardConflicts"]), "after": str(after_quality["hardConflicts"])},
                {
                    "label": "软规则满足度",
                    "before": f"{before_quality['softScore']}%",
                    "after": f"{after_quality['softScore']}%",
                    "positive": after_quality["softScore"] >= before_quality["softScore"],
                },
                {"label": "语数外上午比例", "before": f"{before_quality['morningCoreRate']}%", "after": f"{after_quality['morningCoreRate']}%"},
                {
                    "label": "教师不利时段均匀度",
                    "before": f"{before_quality['teacherBalance']}%",
                    "after": f"{after_quality['teacherBalance']}%",
                    "positive": after_quality["teacherBalance"] >= before_quality["teacherBalance"],
                },
                {"label": "教师日负荷", "before": "合法", "after": "无变化" if valid else "冲突"},
            ],
        }

    def _simulate_swap_entries(
        self,
        entries: list[dict[str, Any]],
        source_id: str,
        target_id: str | None,
        target_day: int,
        target_period: int,
    ) -> list[dict[str, Any]]:
        simulated = [dict(entry) for entry in entries]
        source = next((entry for entry in simulated if entry["id"] == source_id), None)
        target = next((entry for entry in simulated if entry["id"] == target_id), None) if target_id else None
        if not source:
            return simulated
        source_day, source_period = source["day"], source["period"]
        source["day"], source["period"] = target_day, target_period
        if target:
            target["day"], target["period"] = source_day, source_period
        return simulated

    def _teacher_schedule_penalty(self, entries: list[dict[str, Any]], teacher_id: str) -> int:
        teacher_entries = [entry for entry in entries if entry["teacherId"] == teacher_id]
        bad_count = sum(
            1
            for entry in teacher_entries
            if entry["period"] in self.unpopular_periods_for_grade(entry.get("grade", ""))
        )
        by_day: dict[int, set[int]] = {}
        for entry in teacher_entries:
            by_day.setdefault(int(entry["day"]), set()).add(int(entry["period"]))
        consecutive_windows = sum(
            1
            for periods in by_day.values()
            for period in range(1, self.max_periods() - 1)
            if {period, period + 1, period + 2}.issubset(periods)
        )
        concentrated_days = sum(max(0, len(periods) - 2) for periods in by_day.values())
        return bad_count * 5 + consecutive_windows * 8 + concentrated_days * 2

    def swap_suggestions(
        self,
        teacher_id: str | None = None,
        warning_id: str | None = None,
        limit: int = 6,
    ) -> list[dict[str, Any]]:
        """Return ranked, hard-rule-safe swaps that the user can preview before committing."""
        entries = self.entries()
        if not entries:
            return []
        warning = next((item for item in self.quality(entries)["warnings"] if item["id"] == warning_id), None)
        selected_teacher = teacher_id or (warning or {}).get("teacherId")
        warning_kind = (warning or {}).get("kind", "")
        warning_day = (warning or {}).get("day")
        core_subjects = set(json.loads(self.get_setting("core_subjects", '["语文", "数学", "英语"]')))
        before_quality = self.quality(entries)
        before_penalty = self._teacher_schedule_penalty(entries, selected_teacher) if selected_teacher else 0
        by_class_slot = {
            (entry["classId"], int(entry["day"]), int(entry["period"])): entry
            for entry in entries
        }

        sources = [entry for entry in entries if not selected_teacher or entry["teacherId"] == selected_teacher]
        if warning_kind == "teacher-unpopular":
            sources = [
                entry for entry in sources
                if entry["period"] in self.unpopular_periods_for_grade(entry.get("grade", ""))
            ]
        elif warning_kind == "teacher-consecutive" and warning_day is not None:
            sources = [entry for entry in sources if entry["day"] == warning_day]
        elif warning_kind == "core-morning":
            sources = [
                entry for entry in entries
                if entry["subject"] in core_subjects
                and entry["period"] > self.periods_for_grade(entry.get("grade", ""))["morning"]
            ]

        candidates: list[tuple[int, int, int, dict[str, Any]]] = []
        seen_pairs: set[tuple[str, str | None, int, int]] = set()
        for source in sources:
            for day in range(5):
                for period in self.available_periods_for_grade(source.get("grade", "")):
                    if day == source["day"] and period == source["period"]:
                        continue
                    if warning_kind == "core-morning" and period > self.periods_for_grade(source.get("grade", ""))["morning"]:
                        continue
                    target = by_class_slot.get((source["classId"], day, period))
                    target_id = target["id"] if target else None
                    pair_key = (source["id"], target_id, day, period)
                    if pair_key in seen_pairs:
                        continue
                    seen_pairs.add(pair_key)
                    preview = self.swap_preview(source["id"], target_id, day, period)
                    if not preview["valid"]:
                        continue
                    simulated = self._simulate_swap_entries(entries, source["id"], target_id, day, period)
                    after_quality = self.quality(simulated)
                    soft_delta = int(after_quality["softScore"]) - int(before_quality["softScore"])
                    balance_delta = int(after_quality["teacherBalance"]) - int(before_quality["teacherBalance"])
                    if selected_teacher:
                        targeted_delta = before_penalty - self._teacher_schedule_penalty(simulated, selected_teacher)
                    else:
                        targeted_delta = int(after_quality["morningCoreRate"]) - int(before_quality["morningCoreRate"])
                    if targeted_delta <= 0 and soft_delta < 0:
                        continue
                    teacher_name = next(
                        (entry["teacherName"] for entry in entries if entry["teacherId"] == selected_teacher),
                        "",
                    ) if selected_teacher else source["teacherName"]
                    if warning_kind == "teacher-consecutive":
                        reason = f"分散{teacher_name}连续授课"
                    elif warning_kind == "teacher-unpopular":
                        reason = f"减少{teacher_name}末节或不利课节"
                    elif warning_kind == "core-morning":
                        reason = f"将{source['subject']}调整到上午"
                    else:
                        reason = f"改善{teacher_name or source['teacherName']}课表均衡"
                    improvement_parts = []
                    if targeted_delta > 0:
                        improvement_parts.append(f"目标问题改善 {targeted_delta} 级")
                    if soft_delta:
                        improvement_parts.append(f"软规则 {soft_delta:+d}")
                    if balance_delta:
                        improvement_parts.append(f"教师均衡 {balance_delta:+d}")
                    suggestion = {
                        "id": f"suggestion-{source['id']}-{target_id or f'{day}-{period}'}",
                        "teacherId": selected_teacher or source["teacherId"],
                        "teacherName": teacher_name or source["teacherName"],
                        "reason": reason,
                        "improvement": " · ".join(improvement_parts) or "保持硬规则合法",
                        "preview": preview,
                    }
                    candidates.append((targeted_delta, soft_delta, balance_delta, suggestion))

        candidates.sort(key=lambda item: (item[0], item[1], item[2]), reverse=True)
        return [item[3] for item in candidates[: max(1, min(int(limit), 12))]]

    def swap_commit(
        self, source_id: str, target_id: str | None, target_day: int | None, target_period: int | None
    ) -> dict[str, Any]:
        preview = self.swap_preview(source_id, target_id, target_day, target_period)
        if not preview["valid"]:
            raise ValueError("该调课会破坏硬规则，已阻止提交")
        before = self.entries()
        source = preview["source"]
        target = preview["target"]
        destination_day = target["day"] if target else target_day
        destination_period = target["period"] if target else target_period
        with self.conn:
            version = self.get_setting("current_version")
            self.conn.execute(
                "UPDATE schedule_entries SET day = ?, period = ? WHERE id = ? AND version_id = ?",
                (destination_day, destination_period, source_id, version),
            )
            if target:
                self.conn.execute(
                    "UPDATE schedule_entries SET day = ?, period = ? WHERE id = ? AND version_id = ?",
                    (source["day"], source["period"], target_id, version),
                )
            self.set_setting("status", "草稿 · 已保存")
            self.conn.execute("UPDATE operations SET undoable=0 WHERE undone=1")
            detail = f"{source['subject']} 调整至 {DAYS[destination_day]}第{destination_period}节"
            self.add_operation("联动调课", detail, True, {"before": before, "after": self.entries()}, commit=False)
        return self.bootstrap()

    def undo(self) -> dict[str, Any]:
        row = self.conn.execute(
            "SELECT * FROM operations WHERE undoable = 1 AND undone = 0 ORDER BY created_at DESC, rowid DESC LIMIT 1"
        ).fetchone()
        if not row:
            return self.bootstrap()
        payload = json.loads(row["payload_json"])
        before = payload.get("before", [])
        version = self.get_setting("current_version")
        with self.conn:
            for entry in before:
                self.conn.execute(
                    "UPDATE schedule_entries SET day = ?, period = ? WHERE id = ? AND version_id = ?",
                    (entry["day"], entry["period"], entry["id"], version),
                )
            self.conn.execute("UPDATE operations SET undone = 1 WHERE id = ?", (row["id"],))
            self.add_operation("撤销操作", f"已撤销：{row['detail']}", False, {}, commit=False)
        return self.bootstrap()

    def redo(self) -> dict[str, Any]:
        rows = self.conn.execute(
            "SELECT * FROM operations WHERE undoable = 1 AND undone = 1 ORDER BY rowid ASC"
        ).fetchall()
        row = next((item for item in rows if json.loads(item["payload_json"]).get("after")), None)
        if not row:
            return self.bootstrap()
        after = json.loads(row["payload_json"])["after"]
        version = self.get_setting("current_version")
        with self.conn:
            for entry in after:
                self.conn.execute(
                    "UPDATE schedule_entries SET day = ?, period = ? WHERE id = ? AND version_id = ?",
                    (entry["day"], entry["period"], entry["id"], version),
                )
            self.conn.execute("UPDATE operations SET undone = 0 WHERE id = ?", (row["id"],))
            self.add_operation("恢复操作", f"已恢复：{row['detail']}", False, {}, commit=False)
        return self.bootstrap()

    def add_operation(self, action: str, detail: str, undoable: bool, payload: dict[str, Any], *, commit: bool = True) -> None:
        self.conn.execute(
            "INSERT INTO operations(id, action, detail, created_at, undoable, payload_json) VALUES(?, ?, ?, ?, ?, ?)",
            (
                uuid.uuid4().hex,
                action,
                detail,
                datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
                int(undoable),
                json.dumps(payload, ensure_ascii=False),
            ),
        )
        if commit:
            self.conn.commit()
