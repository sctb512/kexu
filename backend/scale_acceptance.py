from __future__ import annotations

import json
import resource
import sys
import tempfile
import time
from collections import Counter
from pathlib import Path


BACKEND_DIR = Path(__file__).resolve().parent
PROJECT_DIR = BACKEND_DIR.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from database import Database  # noqa: E402
from scheduler import solve_schedule  # noqa: E402


OUTPUT_DIR = PROJECT_DIR / "outputs" / "scale-1.6.3"
RESULT_PATH = OUTPUT_DIR / "scale-results.json"


def main() -> None:
    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
    subjects = ["语文", "数学", "英语", "物理", "化学", "生物", "历史", "地理", "道法", "体育", "音乐", "美术", "信息技术", "劳动"]
    grades = [f"测试年级{index}" for index in range(1, 11)]
    with tempfile.TemporaryDirectory(prefix="kexu-scale-") as temp_dir:
        db = Database(str(Path(temp_dir) / "scale.sqlite3"))
        with db.conn:
            db.conn.executemany(
                "INSERT INTO teachers(id, code, name) VALUES(?, ?, ?)",
                [(f"teacher-{index:03d}", f"T{index:03d}", f"压力教师{index:03d}") for index in range(200)],
            )
            classes = []
            for class_index in range(60):
                grade = grades[class_index // 6]
                classes.append((f"class-{class_index:03d}", f"C{class_index:03d}", f"{grade}-{class_index % 6 + 1}班", grade))
            db.conn.executemany(
                "INSERT INTO classes(id, code, name, grade) VALUES(?, ?, ?, ?)", classes
            )
            db.conn.executemany(
                "INSERT INTO grade_curriculum(id, grade, subject, weekly_hours) VALUES(?, ?, ?, ?)",
                [
                    (f"curriculum-{grade_index:02d}-{subject_index:02d}", grade, subject, 3)
                    for grade_index, grade in enumerate(grades)
                    for subject_index, subject in enumerate(subjects)
                ],
            )
            assignments = []
            for class_index, (class_id, _, _, _) in enumerate(classes):
                for subject_index, subject in enumerate(subjects):
                    teacher_index = (class_index * len(subjects) + subject_index) % 200
                    assignments.append(
                        (
                            f"assignment-{class_index:03d}-{subject_index:02d}",
                            class_id,
                            subject,
                            f"teacher-{teacher_index:03d}",
                            3,
                        )
                    )
            db.conn.executemany(
                "INSERT INTO assignments(id, class_id, subject, teacher_id, weekly_hours) VALUES(?, ?, ?, ?, ?)",
                assignments,
            )
            db.set_setting(
                "grade_periods",
                json.dumps({grade: {"morning": 5, "afternoon": 4} for grade in grades}, ensure_ascii=False),
            )
            db.set_setting("school_name", "课序规模压力测试学校")
            db.set_setting("term_title", "1.6.3 规模验收")

        started = time.monotonic()
        result = solve_schedule(db, 35)
        elapsed = round(time.monotonic() - started, 3)
        entries = result["entries"]
        teacher_daily = Counter((entry["teacherId"], entry["day"]) for entry in entries)
        report = {
            "status": "PASS" if result["status"] in {"optimal", "feasible"} and result["quality"]["hardConflicts"] == 0 and len(entries) == 2520 else "FAIL",
            "solverStatus": result["status"],
            "elapsedSeconds": elapsed,
            "classes": 60,
            "teachers": 200,
            "assignments": len(assignments),
            "weeklyLessons": sum(item[4] for item in assignments),
            "scheduledLessons": len(entries),
            "hardConflicts": result["quality"]["hardConflicts"],
            "softScore": result["quality"]["softScore"],
            "morningCoreRate": result["quality"]["morningCoreRate"],
            "teacherBalance": result["quality"]["teacherBalance"],
            "maxTeacherLessonsPerDay": max(teacher_daily.values(), default=0),
            "peakMemoryMiB": round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / (1024 * 1024), 1),
            "messages": result["messages"],
        }
        RESULT_PATH.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
        db.close()
    print(json.dumps(report, ensure_ascii=False, indent=2))
    if report["status"] != "PASS":
        raise SystemExit(1)


if __name__ == "__main__":
    main()
