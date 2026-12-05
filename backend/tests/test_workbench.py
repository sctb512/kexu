import tempfile
from collections import Counter
from contextlib import ExitStack
import unittest
from pathlib import Path

from openpyxl import load_workbook

from service import KexuService


class WorkbenchTest(unittest.TestCase):
    def test_large_demo_keeps_resource_assignments_after_edit(self):
        with tempfile.TemporaryDirectory() as folder, ExitStack() as cleanup:
            root = Path(folder)
            service = KexuService(str(root / "data.sqlite"), str(root / "templates"))
            cleanup.callback(service.db.close)
            self.assertFalse(service.dispatch("workbench.state", {})["data"]["classes"])
            demo = service.dispatch("workbench.loadDemo", {})
            data = demo["data"]
            self.assertEqual(len(data["classes"]), 60)
            self.assertEqual(Counter(item["type"] for item in data["resources"]), {"classroom": 60, "venue": 18})
            self.assertTrue(all(item["resourceId"] for item in data["assignments"]))
            self.assertEqual(sum(item["weeklyHours"] for item in data["assignments"]), 1800)
            editor = demo["editor"]
            editor["tables"]["term"][2][1] = "演示学期（已编辑）"
            checked = service.dispatch("workbench.saveData", {"editor": editor})["validation"]["rows"]
            edited = service.dispatch("workbench.saveData", {"editor": editor, "commit": True, "expected": checked})
            self.assertEqual(edited["state"]["data"]["termTitle"], "演示学期（已编辑）")
            self.assertEqual(len(edited["state"]["data"]["resources"]), 78)
            self.assertTrue(all(item["resourceId"] for item in edited["state"]["data"]["assignments"]))
            self.assertEqual(service.dispatch("workbench.loadDemo", {})["data"]["termTitle"], "演示学期（已编辑）")

    def test_import_rejects_overlapping_clock_and_reports_original_bad_ban_cell(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            service = KexuService(str(root / "data.sqlite"), str(root / "templates"))
            try:
                file = root / "排课.xlsx"
                service.excel.create_import_template(str(file))
                workbook = load_workbook(file)
                workbook["学期设置"]["B27"] = "08:30"
                workbook["课程与任课"]["G5"] = "星期二:1;周五:6;周末:3"
                workbook.save(file)
                workbook.close()
                validation = service.dispatch("workbench.openImport", {"path": str(file)})["validation"]["rows"]
                self.assertTrue(any("重叠" in row["message"] and row["status"] == "error" for row in validation))
                self.assertTrue(any(row.get("sourceCell") == "G5" and "周末:3" in row["message"] for row in validation))
            finally:
                service.db.close()

    def test_optional_resources_and_teacher_aliases_survive_import_and_heading_edit(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            service = KexuService(str(root / "data.sqlite"), str(root / "templates"))
            try:
                file = root / "任课含场地.xlsx"
                service.excel.create_import_template(str(file), include_resources=True)
                workbook = load_workbook(file)
                workbook["课程与任课"]["H5"] = "不存在的教室"
                workbook["课程与任课"]["G5"] = "星期二:1;周五:6"
                workbook.save(file)
                workbook.close()
                incoming = service.dispatch("workbench.openImport", {"path": str(file)})
                self.assertTrue(any(row.get("sourceCell") == "H5" and "未匹配" in row["message"] for row in incoming["validation"]["rows"]))
                editor = incoming["editor"]
                editor["tables"]["courses"][0][7] = "实验室 A"
                saved = service.dispatch("workbench.saveData", {"editor": editor, "commit": True})
                self.assertEqual(saved["validation"]["resourceCount"], 1)
                self.assertIsNotNone(saved["state"])
                data = saved["state"]["data"]
                self.assertEqual(data["assignments"][0]["resourceName"], "实验室 A")
                self.assertEqual(data["teachers"][0]["unavailable"], [{"day": 1, "period": 1}, {"day": 4, "period": 6}])
                result = service.dispatch("workbench.generate", {"mode": "quick", "rules": data["rules"], "subjects": data["coreSubjects"]})
                self.assertEqual(result["quality"]["hardConflicts"], 0)
                adopted = service.dispatch("workbench.mutate", {"action": "accept"})
                scheduled = [entry for entry in adopted["data"]["entries"] if entry.get("resourceName") == "实验室 A"]
                self.assertEqual(len(scheduled), 5)
                self.assertNotIn((2, 1), {(row["day"], row["period"]) for row in scheduled})
                editor["tables"]["term"][1][1] = "新课表抬头"
                renamed = service.dispatch("workbench.saveData", {"editor": editor, "commit": True})
                self.assertEqual(renamed["state"]["data"]["scheduleTitle"], "新课表抬头")
                self.assertEqual(renamed["state"]["data"]["entries"], adopted["data"]["entries"])
                editor["tables"]["courses"][0][3] = 4
                pending = service.dispatch("workbench.saveData", {"editor": editor, "commit": True})
                self.assertTrue(pending["confirmation"]["replan"])
                self.assertIsNone(pending["state"])
            finally:
                service.db.close()

    def test_local_repair_and_template_revision(self):
        import json
        from openpyxl import Workbook
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            service = KexuService(str(root / "db.sqlite"), str(root / "templates"))
            try:
                source = root / "courses.xlsx"
                service.excel.create_import_template(str(source))
                incoming = service.dispatch("workbench.openImport", {"path": str(source)})
                editor = incoming["editor"]
                state = service.dispatch("workbench.saveData", {"editor": editor, "commit": True, "confirmed": True})["state"]
                data = state["data"]
                service.dispatch("workbench.generate", {"mode": "quick", "rules": data["rules"], "subjects": data["coreSubjects"]})
                adopted = service.dispatch("workbench.mutate", {"action": "accept"})["data"]
                unchanged = [entry for entry in adopted["entries"] if entry["teacherName"] == "陈老师"]
                editor["tables"]["courses"][0][4] = "新教师"
                updated = service.dispatch("workbench.saveData", {"editor": editor, "commit": True, "confirmed": True})["state"]["data"]
                repaired = service.dispatch("workbench.generate", {"mode": "local", "rules": updated["rules"], "subjects": updated["coreSubjects"]})
                self.assertEqual(repaired["frozenLessons"], 5)
                positions = lambda rows: {(entry["day"], entry["period"]) for entry in rows}
                self.assertEqual(positions(unchanged), positions([entry for entry in repaired["entries"] if entry["teacherName"] == "陈老师"]))
                service.dispatch("workbench.mutate", {"action": "accept"})
                book = Workbook()
                book.active.title = "课表模板"
                template = root / "template.xlsx"
                book.save(template)
                info = service.excel.import_export_template(str(template), "class")
                template_id = info["template"]["id"]
                output = root / "发布.xlsx"
                service.dispatch("workbench.publish", {"path": str(output), "templates": {"class": template_id}, "export_types": ["class"], "include_index": True})
                before = service.dispatch("workbench.state", {})["binding"]
                self.assertEqual(before["status"], "synced")
                row = service.db.conn.execute("SELECT mapping_json FROM export_templates WHERE id=?", (template_id,)).fetchone()
                mapping = json.loads(row["mapping_json"])
                mapping["grid"]["cellFormat"] = "subject"
                with service.db.conn:
                    service.db.conn.execute("UPDATE export_templates SET mapping_json=? WHERE id=?", (json.dumps(mapping), template_id))
                self.assertEqual(service.dispatch("workbench.state", {})["binding"]["status"], "pending")
                self.assertEqual(service.dispatch("workbench.publish", {})["status"], "synced")
                workbook = load_workbook(output)
                self.assertEqual(len(workbook.sheetnames), 3)
                self.assertEqual(workbook.sheetnames[0], "课表目录")
                self.assertTrue(workbook["课表目录"]["A3"].hyperlink.target.startswith("#'"))
                workbook.close()
            finally:
                service.db.close()

    def test_cross_grade_swap_keeps_classes_and_explains_unavailable_period(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            service = KexuService(str(root / "data.sqlite"), str(root / "templates"))
            try:
                template = root / "任课.xlsx"
                service.excel.create_import_template(str(template))
                workbook = load_workbook(template)
                workbook["学期设置"]["C11"] = 2
                for column, value in enumerate(("2027级", 4, 3), 1):
                    workbook["学期设置"].cell(12, column, value)
                workbook["课程与任课"]["A6"] = "2027级"
                workbook["课程与任课"]["B6"] = "2027级2班"
                workbook.save(template)
                workbook.close()
                self.assertFalse(any(row["status"] == "error" for row in service.excel.validate_import(str(template))["rows"]))
                data = service.excel.commit_import()
                lower, upper = sorted(data["assignments"], key=lambda item: item["grade"])
                service.db.replace_schedule([
                    {**lower, "id": "lower", "day": 0, "period": 1},
                    {**upper, "id": "upper", "day": 0, "period": 2},
                    {**upper, "id": "late", "day": 0, "period": 7},
                ])
                targets = service.dispatch("workbench.targets", {"source_id": "lower", "explain": True, "cells": [
                    {"targetId": "upper", "targetDay": 0, "targetPeriod": 2},
                    {"targetId": "late", "targetDay": 0, "targetPeriod": 7},
                ]})
                self.assertEqual(targets[0]["reasons"], [])
                self.assertIn("2026级1班的作息没有这一课节", targets[1]["reasons"])
                result = service.dispatch("workbench.mutate", {
                    "action": "swap", "sourceId": "lower", "targetId": "upper", "targetDay": 0, "targetPeriod": 2,
                })
                entries = {entry["id"]: entry for entry in result["data"]["entries"]}
                self.assertEqual((entries["lower"]["period"], entries["lower"]["classId"]), (2, lower["classId"]))
                self.assertEqual((entries["upper"]["period"], entries["upper"]["classId"]), (1, upper["classId"]))
            finally:
                service.db.close()

    def test_display_settings_update_bound_excel_without_changing_lessons(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            service = KexuService(str(root / "data.sqlite"), str(root / "templates"))
            try:
                source = root / "导入.xlsx"
                service.excel.create_import_template(str(source))
                service.excel.validate_import(str(source))
                data = service.excel.commit_import()
                with service.db.conn:
                    service.db.conn.executemany(
                        "INSERT INTO resources(id, code, name, type) VALUES(?,?,?,?)",
                        [("room", "R1", "演示行政教室", "classroom"), ("venue", "R2", "演示专用场地", "venue")],
                    )
                    service.db.conn.executemany(
                        "UPDATE assignments SET resource_id=? WHERE id=?",
                        [(resource, assignment["id"]) for resource, assignment in zip(("room", "venue"), data["assignments"])],
                    )
                service.dispatch("workbench.generate", {"mode": "quick", "rules": data["rules"], "subjects": data["coreSubjects"]})
                adopted = service.dispatch("workbench.mutate", {"action": "accept"})
                output = root / "全部课表.xlsx"
                self.assertEqual(service.dispatch("workbench.publish", {"path": str(output), "export_types": ["all", "class", "teacher", "classroom", "venue"]})["status"], "synced")

                def sheet_text(prefix):
                    with output.open("rb") as stream:
                        workbook = load_workbook(stream, read_only=True)
                        try:
                            return " ".join(str(value) for sheet in workbook if sheet.title.startswith(prefix)
                                            for row in sheet.values for value in row if value)
                        finally:
                            workbook.close()

                self.assertIn("演示行政教室", sheet_text("班级-"))
                self.assertIn("演示专用场地", sheet_text("班级-"))
                saved = service.dispatch("workbench.saveDisplay", {"display": {
                    "teacher": False, "className": False, "classroom": False, "venue": True, "bellNotes": False,
                }})
                self.assertEqual(saved["binding"]["status"], "pending")
                self.assertEqual(service.dispatch("workbench.publish", {})["status"], "synced")
                class_text = sheet_text("班级-")
                self.assertNotIn("演示行政教室", class_text)
                self.assertNotIn("刘老师", class_text)
                self.assertNotIn("眼保健操", class_text)
                self.assertIn("演示专用场地", class_text)
                self.assertIn("08:10", class_text)
                self.assertIn("演示行政教室", sheet_text("教室-"))  # The named view still exists.
                state = service.dispatch("workbench.state", {})
                self.assertEqual(state["data"]["entries"], adopted["data"]["entries"])
                self.assertEqual(state["display"], saved["display"])
            finally:
                service.db.close()

    def test_edit_solve_swap_publish_and_recover(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            db = root / "data.sqlite"
            service = KexuService(str(db), str(root / "templates"))

            def call(method, **params):
                return service.dispatch(f"workbench.{method}", params)

            self.assertEqual(call("state")["data"]["assignments"], [])
            source = root / "导入.xlsx"
            service.excel.create_import_template(str(source))
            editor = call("openImport", path=str(source))["editor"]
            editor["tables"]["courses"][0][3] = "错误"
            invalid = call("saveData", editor=editor)["validation"]["rows"]
            self.assertTrue(any(row["status"] == "error" and row.get("editorIndex") == 0 for row in invalid))

            editor["tables"]["courses"][0][3] = 20
            overload = call("saveData", editor=editor)["validation"]["rows"]
            self.assertTrue(any("每日最多 3 节" in row["message"] for row in overload))
            editor["tables"]["courses"][0][3] = 4
            editor["tables"]["courses"][1][3] = 4
            editor["tables"]["courses"].append(["2026级", "2026级1班", "数学", 3, "周老师", "", ""])
            rows = call("saveData", editor=editor)["validation"]["rows"]
            state = call("saveData", editor=editor, commit=True, expected=rows)["state"]
            self.assertIsNotNone(state)
            rules = state["data"]["rules"]
            result = call("generate", mode="quick", rules=rules, subjects=["语文", "数学"])
            self.assertTrue(result["candidate"])
            self.assertEqual(result["quality"]["scheduled"], 11)
            self.assertEqual(result["quality"]["hardConflicts"], 0)
            self.assertFalse(call("state")["data"]["entries"])
            state = call("mutate", action="accept")
            self.assertEqual(len(state["data"]["entries"]), 11)
            destination = root / "全部课表.xlsx"
            binding = call("publish", path=str(destination))
            self.assertEqual(binding["status"], "synced")
            original = destination.read_bytes()
            with destination.open("rb") as source_file:
                workbook = load_workbook(source_file)
                self.assertEqual(len(workbook.sheetnames), 7)
                self.assertEqual(workbook.sheetnames[0], "课表目录")
                self.assertTrue(workbook["课表目录"]["A3"].hyperlink)
                self.assertTrue(any("08:10" in str(cell.value) for sheet in workbook for row in sheet for cell in row))
                workbook.close()

            initial_lesson = next(item for item in state["data"]["entries"] if item["subject"] == "语文")

            def move(state, excluded=None):
                entries = state["data"]["entries"]
                source = next(item for item in entries if item["id"] == initial_lesson["id"])
                occupied = {(e["day"], e["period"]) for e in entries if e["classId"] == source["classId"]}
                cells = [
                    {"targetDay": day, "targetPeriod": period}
                    for day in range(5) for period in range(1, 8) if (day, period) not in occupied and (day, period) != excluded
                ]
                targets = call("targets", source_id=source["id"], cells=cells)
                self.assertTrue(targets)
                for target in targets:
                    preview = service.dispatch("schedule.swapPreview", {"sourceId": source["id"], **target})
                    self.assertTrue(preview["valid"])
                return call("mutate", action="swap", sourceId=source["id"], **targets[0])

            first = move(state)
            second = move(first, (initial_lesson["day"], initial_lesson["period"]))
            self.assertEqual(second["binding"]["status"], "pending")
            self.assertEqual(destination.read_bytes(), original)
            self.assertEqual(call("publish")["status"], "synced")
            self.assertNotEqual(destination.read_bytes(), original)
            updated = next(item for item in second["data"]["entries"] if item["id"] == initial_lesson["id"])
            workbook = load_workbook(destination)
            try:
                for export_type, name in (("班级", updated["className"]), ("教师", updated["teacherName"])):
                    sheet = next(ws for ws in workbook if ws.title.startswith(export_type) and name in ws.title)
                    self.assertIn("语文", sheet.cell(updated["period"] + 4, updated["day"] + 2).value)
                    self.assertFalse(sheet.cell(initial_lesson["period"] + 4, initial_lesson["day"] + 2).value)
            finally:
                workbook.close()
            self.assertEqual(call("mutate", action="undo")["data"]["entries"], first["data"]["entries"])
            self.assertEqual(call("mutate", action="undo")["data"]["entries"], state["data"]["entries"])
            self.assertEqual(call("mutate", action="redo")["data"]["entries"], first["data"]["entries"])
            self.assertEqual(call("mutate", action="redo")["data"]["entries"], second["data"]["entries"])
            destination.write_bytes(b"externally edited")
            service.db.close()
            service = KexuService(str(db), str(root / "templates"))
            self.assertEqual(call("publish")["status"], "conflict")
            self.assertEqual(destination.read_bytes(), b"externally edited")
            self.assertEqual(call("publish", path=str(root / "已重新绑定.xlsx"))["status"], "synced")
            editor["tables"]["courses"][0][3] = 5
            validation = call("saveData", editor=editor)["validation"]["rows"]
            stale = call("saveData", editor=editor, commit=True, expected=validation)["state"]
            self.assertFalse(stale["data"]["entries"])
            self.assertEqual(stale["previous"]["entries"], second["data"]["entries"])
            self.assertEqual(stale["binding"]["status"], "awaiting-schedule")
            service.db.close()
