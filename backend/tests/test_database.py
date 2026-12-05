import tempfile
import unittest
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from database import Database


class DatabaseTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.db = Database(str(Path(self.temp.name) / "test.sqlite3"), seed_demo=True)

    def tearDown(self):
        self.db.close()
        self.temp.cleanup()

    def test_seed_has_conflict_free_schedule(self):
        data = self.db.bootstrap()
        self.assertEqual(data["schoolName"], "实验学校")
        self.assertGreater(len(data["entries"]), 0)
        self.assertEqual(data["quality"]["hardConflicts"], 0)

    def test_swap_preview_and_undo(self):
        entries = self.db.entries()
        source = entries[0]
        target = next(entry for entry in entries if entry["classId"] == source["classId"] and entry["day"] != source["day"])
        preview = self.db.swap_preview(source["id"], target["id"], None, None)
        self.assertTrue(preview["valid"])
        self.db.swap_commit(source["id"], target["id"], None, None)
        moved = next(entry for entry in self.db.entries() if entry["id"] == source["id"])
        self.assertEqual((moved["day"], moved["period"]), (target["day"], target["period"]))
        self.db.undo()
        restored = next(entry for entry in self.db.entries() if entry["id"] == source["id"])
        self.assertEqual((restored["day"], restored["period"]), (source["day"], source["period"]))

    def test_swap_undo_and_redo(self):
        source = self.db.entries()[0]
        target = next(entry for entry in self.db.entries() if entry["classId"] == source["classId"] and entry["day"] != source["day"])
        committed = self.db.swap_commit(source["id"], target["id"], None, None)
        moved = next(entry for entry in committed["entries"] if entry["id"] == source["id"])
        self.assertEqual((moved["day"], moved["period"]), (target["day"], target["period"]))
        self.db.undo()
        redone = self.db.redo()
        moved_again = next(entry for entry in redone["entries"] if entry["id"] == source["id"])
        self.assertEqual((moved_again["day"], moved_again["period"]), (target["day"], target["period"]))

    def test_quality_warning_can_generate_ranked_legal_swap_suggestions(self):
        warning = next(item for item in self.db.quality()["warnings"] if item.get("teacherId"))
        suggestions = self.db.swap_suggestions(warning_id=warning["id"], limit=4)
        self.assertGreater(len(suggestions), 0)
        self.assertLessEqual(len(suggestions), 4)
        self.assertTrue(all(item["preview"]["valid"] for item in suggestions))
        self.assertTrue(all(item["preview"]["qualityDelta"][0]["after"] == "0" for item in suggestions))
        self.assertTrue(all(item["teacherId"] == warning["teacherId"] for item in suggestions))

    def test_settings_are_persisted(self):
        entry_count = len(self.db.entries())
        result = self.db.update_settings({"schoolName": "明德实验学校", "termTitle": "2026年秋季学期", "gradePeriods": self.db.grade_periods()})
        self.assertEqual(result["schoolName"], "明德实验学校")
        self.assertTrue(result["periodConfig"]["byGrade"])
        self.assertTrue(all(item["total"] == 7 for item in result["periodConfig"]["byGrade"]))
        self.assertEqual(len(result["entries"]), entry_count, "仅修改学校或学期信息不应清空课表")

    def test_period_boundary_change_invalidates_schedule(self):
        original_count = len(self.db.entries())
        periods = [{**item, "afternoon": 2} for item in self.db.grade_periods()]
        result = self.db.update_settings({"schoolName": "实验学校", "termTitle": "2026年秋季学期", "gradePeriods": periods})
        self.assertEqual(result["entries"], [])
        self.assertEqual(result["status"], "数据已更新 · 待重新排课")
        self.assertEqual(len(result["recoveryPoints"]), 1)
        restored = self.db.restore_recovery_point(result["recoveryPoints"][0]["id"])
        self.assertEqual(len(restored["entries"]), original_count)
        self.assertTrue(all(item["afternoon"] == 3 for item in restored["periodConfig"]["byGrade"]))

    def test_optimization_candidate_survives_restart_and_rejects_stale_source(self):
        self.db.set_setting("school_name", "候选持久化测试学校")
        before_quality = self.db.quality()
        payload = {
            "status": "feasible",
            "entries": self.db.entries(),
            "quality": before_quality,
            "messages": ["候选已生成"],
            "elapsedMs": 1200,
            "candidate": True,
            "beforeQuality": before_quality,
        }
        self.db.save_schedule_candidate(payload)
        database_path = self.db.path
        self.db.close()
        self.db = Database(str(database_path))
        restored = self.db.bootstrap()["pendingCandidate"]
        self.assertIsNotNone(restored)
        self.assertEqual(restored["quality"]["softScore"], before_quality["softScore"])

        source = self.db.entries()[0]
        target = next(item for item in self.db.entries() if item["classId"] == source["classId"] and item["day"] != source["day"])
        self.db.swap_commit(source["id"], target["id"], None, None)
        self.assertIsNone(self.db.bootstrap()["pendingCandidate"])

    def test_each_grade_has_an_independent_period_boundary(self):
        periods = self.db.grade_periods()
        self.assertGreaterEqual(len(periods), 2)
        changed = [
            {**item, "morning": 3 if index == 0 else 4, "afternoon": 2 if index == 0 else 3}
            for index, item in enumerate(periods)
        ]
        result = self.db.update_settings({"schoolName": "实验学校", "termTitle": "2026年秋季学期", "gradePeriods": changed})
        self.assertEqual(result["periodConfig"]["byGrade"][0]["morning"], 3)
        self.assertEqual(result["periodConfig"]["byGrade"][0]["afternoon"], 2)
        self.assertEqual(result["periodConfig"]["byGrade"][1]["afternoon"], 3)
        self.assertEqual(result["periodConfig"]["maxMorning"], 4)
        self.assertEqual(self.db.available_periods_for_grade(changed[0]["grade"]), [1, 2, 3, 5, 6])

    def test_new_database_starts_without_school_data(self):
        empty = Database(str(Path(self.temp.name) / "empty.sqlite3"))
        try:
            data = empty.bootstrap()
            self.assertEqual(data["schoolName"], "未设置学校")
            self.assertEqual(data["termTitle"], "未设置学期")
            self.assertEqual(data["status"], "等待导入数据")
            self.assertEqual(data["teachers"], [])
            self.assertEqual(data["classes"], [])
            self.assertEqual(data["resources"], [])
            self.assertEqual(data["assignments"], [])
            self.assertEqual(data["entries"], [])
            self.assertEqual(data["recoveryPoints"], [])
            self.assertEqual(data["workflowMode"], "classic")
            self.assertGreater(len(data["rules"]), 0)
        finally:
            empty.close()

    def test_untouched_legacy_demo_is_removed_on_upgrade(self):
        legacy_path = Path(self.temp.name) / "legacy.sqlite3"
        legacy = Database(str(legacy_path), seed_demo=True)
        legacy.close()
        upgraded = Database(str(legacy_path))
        try:
            data = upgraded.bootstrap()
            self.assertEqual(data["status"], "等待导入数据")
            self.assertEqual(data["teachers"], [])
            self.assertEqual(data["entries"], [])
        finally:
            upgraded.close()

    def test_classic_workflow_mode_and_assignment_edit_are_persisted(self):
        changed = self.db.update_workflow_mode("classic")
        self.assertEqual(changed["workflowMode"], "classic")
        assignment = changed["assignments"][0]
        updated = self.db.upsert_assignments([
            {
                "id": assignment["id"],
                "classId": assignment["classId"],
                "subject": assignment["subject"],
                "teacherId": assignment["teacherId"],
                "weeklyHours": assignment["weeklyHours"] + 1,
                "resourceId": assignment["resourceId"],
            }
        ])
        edited = next(item for item in updated["assignments"] if item["id"] == assignment["id"])
        self.assertEqual(edited["weeklyHours"], assignment["weeklyHours"] + 1)
        self.assertEqual(updated["entries"], [])
        self.assertEqual(updated["status"], "数据已更新 · 待重新排课")

    def test_assignment_batch_validation_is_atomic(self):
        before = self.db.assignments()
        first = before[0]
        with self.assertRaisesRegex(ValueError, "重复"):
            self.db.upsert_assignments([
                {
                    "classId": first["classId"],
                    "subject": first["subject"],
                    "teacherId": first["teacherId"],
                    "weeklyHours": 2,
                    "resourceId": first["resourceId"],
                }
            ])
        self.assertEqual(self.db.assignments(), before)

    def test_curriculum_hours_cascade_to_teaching_plan(self):
        data = self.db.bootstrap()
        curriculum = next(item for item in data["gradeCurriculum"] if item["grade"] == "七年级" and item["subject"] == "语文")
        updated = self.db.upsert_curriculum([{**curriculum, "weeklyHours": 6}])
        assignment = next(item for item in updated["assignments"] if item["grade"] == "七年级" and item["subject"] == "语文")
        self.assertEqual(assignment["weeklyHours"], 6)
        self.assertEqual(updated["entries"], [])

    def test_class_metadata_changes_preserve_existing_schedule(self):
        data = self.db.bootstrap()
        class_item = next(item for item in data["classes"] if item["code"] == "C701")
        entry_count = len(data["entries"])
        updated = self.db.upsert_classes([{
            **class_item,
            "name": "七年级一班",
            "headTeacher": "新班主任",
            "classroom": "新701教室",
        }])
        self.assertEqual(len(updated["entries"]), entry_count)
        changed = next(item for item in updated["classes"] if item["id"] == class_item["id"])
        self.assertEqual(changed["name"], "七年级一班")

    def test_linked_class_cannot_change_grade_silently(self):
        data = self.db.bootstrap()
        class_item = next(item for item in data["classes"] if item["code"] == "C701")
        with self.assertRaisesRegex(ValueError, "修改年级前"):
            self.db.upsert_classes([{**class_item, "grade": "八年级"}])
        self.assertGreater(len(self.db.entries()), 0)

    def test_unlinked_curriculum_changes_preserve_existing_schedule(self):
        entry_count = len(self.db.entries())
        updated = self.db.upsert_curriculum([{"grade": "七年级", "subject": "书法", "weeklyHours": 1}])
        self.assertEqual(len(updated["entries"]), entry_count)
        item = next(row for row in updated["gradeCurriculum"] if row["subject"] == "书法")
        deleted = self.db.delete_curriculum(item["id"])
        self.assertEqual(len(deleted["entries"]), entry_count)

    def test_linked_curriculum_cannot_be_renamed_silently(self):
        data = self.db.bootstrap()
        curriculum = next(item for item in data["gradeCurriculum"] if item["grade"] == "七年级" and item["subject"] == "语文")
        with self.assertRaisesRegex(ValueError, "只能修改周课时"):
            self.db.upsert_curriculum([{**curriculum, "subject": "语文阅读"}])
        self.assertGreater(len(self.db.entries()), 0)

    def test_teaching_plan_derives_hours_and_creates_teacher(self):
        data = self.db.bootstrap()
        class_item = next(item for item in data["classes"] if item["code"] == "C702")
        result = self.db.upsert_teaching_plan([
            {
                "classId": class_item["id"],
                "subject": "语文",
                "teacherCode": "T099",
                "teacherName": "新教师",
            }
        ])
        saved = next(item for item in result["assignments"] if item["classId"] == class_item["id"] and item["subject"] == "语文")
        self.assertEqual(saved["weeklyHours"], 5)
        teacher = next(item for item in result["teachers"] if item["code"] == "T099")
        self.assertIn(class_item["name"], teacher["mainClasses"])

    def test_teacher_name_preserves_schedule_but_unavailable_invalidates_it(self):
        teacher = self.db.teachers()[0]
        entry_count = len(self.db.entries())
        renamed = self.db.update_teachers([{
            "id": teacher["id"],
            "name": f"{teacher['name']}（新）",
            "unavailable": teacher["unavailable"],
        }])
        self.assertEqual(len(renamed["entries"]), entry_count)
        self.assertEqual(next(item for item in renamed["teachers"] if item["id"] == teacher["id"])["name"], f"{teacher['name']}（新）")
        changed = self.db.update_teachers([{
            "id": teacher["id"],
            "name": f"{teacher['name']}（新）",
            "unavailable": [{"day": 0, "period": 1}],
        }])
        self.assertEqual(changed["entries"], [])
        self.assertEqual(changed["status"], "数据已更新 · 待重新排课")


if __name__ == "__main__":
    unittest.main()
