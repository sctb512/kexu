import tempfile
import unittest
from unittest.mock import patch
from pathlib import Path
import sys

from openpyxl import Workbook, load_workbook

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from database import Database
from excel_service import ExcelService


class ExcelTests(unittest.TestCase):
    def test_import_releases_workbook_on_success_invalid_format_and_parser_failure(self):
        path = Path(self.temp.name) / '源文件.xlsx'
        self.excel.create_import_template(str(path))
        captured=[]
        def capture(*args,**kwargs):
            book=load_workbook(*args,**kwargs);captured.append(book);return book
        with patch('excel_service.load_workbook',side_effect=capture):
            self.excel.validate_import(str(path))
            self.assertIsNone(captured[-1]._archive.fp)
            with patch.object(self.excel,'_validate_import_workbook',side_effect=ValueError('parser failure')):
                with self.assertRaisesRegex(ValueError,'parser failure'): self.excel.validate_import(str(path))
            self.assertIsNone(captured[-1]._archive.fp)
            self.assertIsNone(self.excel.pending_import)
            invalid=Workbook();invalid.save(path);invalid.close()
            result=self.excel.validate_import(str(path))
            self.assertTrue(any(item['status']=='error' for item in result['rows']))
            self.assertIsNone(captured[-1]._archive.fp)
            path.rename(path.with_name('可替换.xlsx'))

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        root = Path(self.temp.name)
        self.db = Database(str(root / "test.sqlite3"), seed_demo=True)
        self.excel = ExcelService(self.db, str(root / "templates"))

    def tearDown(self):
        self.db.close()
        self.temp.cleanup()

    def test_template_label_validation_matches_rendered_axes(self):
        book = Workbook()
        path = Path(self.temp.name) / "标题方向.xlsx"
        book.save(path)
        book.close()
        template = self.excel.import_export_template(str(path), "class")["template"]
        # Default A6 labels run vertically beside the B6 data matrix.
        self.excel.save_export_template(template)
        template["mapping"]["grid"].update(orientation="days-rows", dayLabelAnchor="A6", periodLabelAnchor="B5")
        self.excel.save_export_template(template)
        template["mapping"]["grid"]["periodLabelAnchor"] = "B6"
        with self.assertRaisesRegex(ValueError, "标题不能与课表数据区域重叠"):
            self.excel.save_export_template(template)

    def test_import_template_round_trip_validates(self):
        path = Path(self.temp.name) / "template.xlsx"
        self.excel.create_import_template(str(path))
        workbook = load_workbook(path)
        self.assertEqual(workbook.sheetnames, ["学期设置", "课程与任课"])
        settings_values = [cell.value for row in workbook["学期设置"] for cell in row if cell.value]
        self.assertLess(settings_values.index("各年级每天课节数"), settings_values.index("每日作息基础"))
        self.assertIn("课前与课间安排（可多行）", settings_values)
        self.assertNotIn("常规课间分钟", settings_values)
        self.assertNotIn("启用大课间", settings_values)
        course_header = [cell.value for cell in workbook["课程与任课"][4]]
        self.assertEqual(course_header, ["年级", "班级名称", "科目", "每周课时", "教师姓名", "同名教师标识（选填）", "教师不可排时段（选填）"])
        forbidden = {"教师代码", "班级代码", "班主任", "默认教室", "教室", "场地", "资源代码"}
        self.assertFalse(any(cell.value in forbidden for sheet in workbook for row in sheet for cell in row))
        workbook.close()
        result = self.excel.validate_import(str(path))
        self.assertFalse(result["cancelled"])
        self.assertFalse(any(row["status"] == "error" for row in result["rows"]))
        self.assertFalse(result["diff"]["isInitialImport"])
        self.assertGreater(result["diff"]["summary"]["removed"], 0)
        self.assertTrue(any(group["label"] == "课程与任课" for group in result["diff"]["groups"]))
        imported = self.excel.commit_import()
        self.assertEqual(imported["scheduleTitle"], "示例学校课程表")
        self.assertEqual(len(imported["classes"]), 2)
        self.assertEqual(len(imported["teachers"]), 2)
        self.assertEqual(len(imported["assignments"]), 2)
        self.assertEqual(len(imported["gradeCurriculum"]), 1)
        self.assertEqual(imported["periodConfig"]["byGrade"], [{"grade": "2026级", "morning": 4, "afternoon": 3, "total": 7}])
        self.assertEqual(imported["teachers"][0]["mainGrades"], ["2026级"])
        self.assertEqual(imported["teachers"][0]["mainClasses"], ["2026级1班"])
        self.assertEqual(len(imported["teachers"][0]["unavailable"]), 2)
        self.assertEqual(imported["periodConfig"]["times"][0]["label"], "08:10–08:50")
        self.assertEqual(imported["periodConfig"]["times"][0]["beforeStart"], "08:00")
        self.assertEqual(imported["periodConfig"]["times"][1]["label"], "09:05–09:45")
        self.assertIn("眼保健操", imported["periodConfig"]["times"][1]["beforeLabel"])
        self.assertEqual(imported["periodConfig"]["times"][2]["label"], "10:15–10:55")
        self.assertEqual(imported["periodConfig"]["times"][4]["label"], "13:35–14:15")
        self.assertEqual(imported["periodConfig"]["times"][4]["beforeStart"], "13:25")
        self.assertEqual(imported["resources"], [])
        self.assertIsNone(imported["assignments"][0].get("resourceId"))

    def test_same_name_teacher_marker_disambiguates_without_codes(self):
        path = Path(self.temp.name) / "same-name-teachers.xlsx"
        self.excel.create_import_template(str(path))
        workbook = load_workbook(path)
        sheet = workbook["课程与任课"]
        sheet.append(["2026级", "2026级1班", "数学", 5, "张伟", "东校区", ""])
        sheet.append(["2026级", "2026级2班", "数学", 5, "张伟", "西校区", ""])
        workbook.save(path)
        workbook.close()
        result = self.excel.validate_import(str(path))
        self.assertFalse(any(row["status"] == "error" for row in result["rows"]))
        imported = self.excel.commit_import()
        names = {teacher["name"] for teacher in imported["teachers"]}
        self.assertIn("张伟（东校区）", names)
        self.assertIn("张伟（西校区）", names)

    def test_same_name_teacher_marker_cannot_be_partially_filled(self):
        path = Path(self.temp.name) / "mixed-same-name-marker.xlsx"
        self.excel.create_import_template(str(path))
        workbook = load_workbook(path)
        sheet = workbook["课程与任课"]
        sheet.append(["2026级", "2026级1班", "数学", 5, "张伟", "东校区", ""])
        sheet.append(["2026级", "2026级2班", "数学", 5, "张伟", "", ""])
        workbook.save(path)
        workbook.close()
        result = self.excel.validate_import(str(path))
        self.assertTrue(any(row["status"] == "error" and "不能部分填写" in row["message"] for row in result["rows"]))

    def test_auto_event_slots_follow_edited_grade_counts_without_cached_formula_results(self):
        path = Path(self.temp.name) / "动态课节.xlsx"
        self.excel.create_import_template(str(path))
        with path.open("rb") as stream:
            workbook = load_workbook(stream)
        settings = workbook["学期设置"]
        settings["B11"] = 5
        settings["C11"] = 1
        self.assertIn("上午第5节前", settings["A38"].value)
        settings["B38"] = 8
        settings["C38"] = "第五节前准备"
        workbook.save(path)
        workbook.close()

        result = self.excel.validate_import(str(path))
        self.assertFalse(any(row["status"] == "error" for row in result["rows"]), result["rows"])
        saved = self.excel.commit_import()
        slots = {(event["session"], event["beforePeriod"]) for event in saved["bellSchedule"]["events"]}
        self.assertIn(("morning", 5), slots)
        self.assertIn(("afternoon", 1), slots)
        self.assertNotIn(("afternoon", 2), slots)
        self.assertNotIn(("afternoon", 3), slots)

    def test_schedule_event_period_must_exist(self):
        path = Path(self.temp.name) / "template-with-invalid-event.xlsx"
        self.excel.create_import_template(str(path))
        workbook = load_workbook(path)
        workbook["学期设置"]["A31"] = "上午第8节前"
        workbook.save(path)
        workbook.close()

        result = self.excel.validate_import(str(path))
        self.assertTrue(any(row["status"] == "error" and "上午最多只有4节" in row["message"] for row in result["rows"]))

    def test_multiple_events_at_one_slot_are_imported_and_exact_duplicates_rejected(self):
        path = Path(self.temp.name) / "template-with-multiple-events.xlsx"
        self.excel.create_import_template(str(path))
        workbook = load_workbook(path)
        workbook["学期设置"]["A38"] = "上午第1节前"
        workbook["学期设置"]["B38"] = 5
        workbook["学期设置"]["C38"] = "集合"
        workbook.save(path)
        workbook.close()
        result = self.excel.validate_import(str(path))
        self.assertFalse(any(row["status"] == "error" for row in result["rows"]))
        imported = self.excel.commit_import()
        self.assertEqual(len(imported["bellSchedule"]["events"]), 8)
        self.assertEqual(imported["periodConfig"]["times"][0]["beforeStart"], "07:55")
        self.assertIn("预备、集合", imported["periodConfig"]["times"][0]["beforeLabel"])

        self.excel.create_import_template(str(path))
        workbook = load_workbook(path)
        workbook["学期设置"]["A38"] = "上午第1节前"
        workbook["学期设置"]["B38"] = 5
        workbook["学期设置"]["C38"] = "预备"
        workbook.save(path)
        workbook.close()
        result = self.excel.validate_import(str(path))
        self.assertTrue(any(row["status"] == "error" and "预备" in row["message"] and "重复" in row["message"] for row in result["rows"]))

    def test_packaged_template_asset_uses_names_only(self):
        path = Path(__file__).resolve().parents[2] / "electron" / "assets" / "课序排课数据模板.xlsx"
        self.assertTrue(path.exists())
        workbook = load_workbook(path)
        self.assertEqual(workbook.sheetnames, ["学期设置", "课程与任课"])
        settings_values = [cell.value for row in workbook["学期设置"] for cell in row if cell.value]
        self.assertIn("各年级每天课节数", settings_values)
        self.assertIn("每日作息基础", settings_values)
        self.assertIn("课前与课间安排（可多行）", settings_values)
        self.assertLess(settings_values.index("各年级每天课节数"), settings_values.index("每日作息基础"))
        self.assertNotIn("教室场地", workbook.sheetnames)
        self.assertNotIn("教师任课", workbook.sheetnames)
        self.assertIn("课程与任课", workbook.sheetnames)
        forbidden = {"教师代码", "班级代码", "班主任", "默认教室", "资源代码"}
        self.assertFalse(any(cell.value in forbidden for sheet in workbook for row in sheet for cell in row))
        workbook.close()

        result = self.excel.validate_import(str(path))
        self.assertFalse(any(row["status"] == "error" for row in result["rows"]))

    def test_legacy_separate_teacher_and_assignment_sheets_are_rejected(self):
        path = Path(self.temp.name) / "legacy-template.xlsx"
        workbook = Workbook()
        workbook.active.title = "学期设置"
        workbook.create_sheet("年级班级")
        workbook.create_sheet("教师")
        workbook.create_sheet("任课安排")
        workbook.save(path)
        workbook.close()

        result = self.excel.validate_import(str(path))
        self.assertTrue(any(row["sheet"] == "课程与任课" and row["status"] == "error" for row in result["rows"]))

    def test_default_exports(self):
        for export_type in ["all", "class", "teacher", "classroom", "venue"]:
            result = self.excel.export(export_type, self.temp.name)
            self.assertTrue(Path(result["paths"][0]).exists())

    def test_master_export_uses_five_vertical_day_sections_in_one_sheet(self):
        result = self.excel.export("all", self.temp.name)
        workbook = load_workbook(result["paths"][0], read_only=False, data_only=False)
        self.assertEqual(workbook.sheetnames, ["全校总课表"])
        sheet = workbook["全校总课表"]
        self.assertLessEqual(sheet.max_column, 10)
        values = [sheet.cell(row, 1).value for row in range(1, sheet.max_row + 1)]
        self.assertTrue(all(day in values for day in ["周一", "周二", "周三", "周四", "周五"]))
        header_values = [sheet.cell(row, column).value for row in range(1, sheet.max_row + 1) for column in range(1, sheet.max_column + 1)]
        self.assertTrue(any(isinstance(value, str) and "08:10–08:50" in value for value in header_values))
        workbook.close()

    def test_batch_export_defaults_to_single_workbook_with_type_sheets(self):
        root = Path(self.temp.name) / "batch-workbook"
        result = self.excel.export_all(str(root))
        expected_sheet_count = (
            1
            + len(self.db.classes())
            + len(self.db.teachers())
            + len([item for item in self.db.resources() if item["type"] == "classroom"])
            + len([item for item in self.db.resources() if item["type"] == "venue"])
        )
        self.assertEqual(result["layout"], "workbook")
        self.assertEqual(len(result["paths"]), 1)
        self.assertEqual(result["sheetCount"], expected_sheet_count)
        workbook = load_workbook(result["paths"][0], read_only=True, data_only=False)
        self.assertEqual(workbook.sheetnames, result["sheetNames"])
        self.assertEqual(workbook.sheetnames[0], "全校总课表")
        self.assertTrue(any(name.startswith("班级-") for name in workbook.sheetnames))
        self.assertTrue(any(name.startswith("教师-") for name in workbook.sheetnames))
        self.assertTrue(all(len(name) <= 31 for name in workbook.sheetnames))
        workbook.close()

    def test_batch_export_can_create_five_type_directories(self):
        root = Path(self.temp.name) / "batch-export"
        result = self.excel.export_all(str(root), layout="directories")
        expected = ["全校总课表", "班级课表", "教师课表", "教室课表", "场地课表"]
        self.assertEqual(result["layout"], "directories")
        self.assertEqual(result["directories"], expected)
        self.assertEqual(len(result["paths"]), 5)
        self.assertEqual([Path(path).parent.name for path in result["paths"]], expected)
        for path in result["paths"]:
            workbook = load_workbook(path, read_only=True, data_only=False)
            self.assertGreaterEqual(len(workbook.sheetnames), 1)
            workbook.close()

    def test_batch_export_can_omit_empty_classroom_and_venue_types(self):
        path = Path(self.temp.name) / "no-resources.xlsx"
        self.excel.create_import_template(str(path))
        validation = self.excel.validate_import(str(path))
        self.assertFalse(any(row["status"] == "error" for row in validation["rows"]))
        self.excel.commit_import()

        workbook_result = self.excel.export_all(
            str(Path(self.temp.name) / "omit-empty-workbook"),
            include_empty_types=False,
        )
        self.assertEqual(workbook_result["omittedTypes"], ["教室课表", "场地课表"])
        workbook = load_workbook(workbook_result["paths"][0], read_only=True)
        self.assertFalse(any(name.startswith("教室-") or name.startswith("场地-") for name in workbook.sheetnames))
        workbook.close()

        directory_result = self.excel.export_all(
            str(Path(self.temp.name) / "omit-empty-directories"),
            layout="directories",
            include_empty_types=False,
        )
        self.assertEqual(directory_result["directories"], ["全校总课表", "班级课表", "教师课表"])
        self.assertEqual(len(directory_result["paths"]), 3)

    def test_batch_export_template_failure_leaves_no_partial_workbooks(self):
        root = Path(self.temp.name) / "failed-batch-export"
        with self.assertRaisesRegex(ValueError, "自定义模板不存在"):
            self.excel.export_all(str(root), {"teacher": "missing-template"})
        self.assertEqual(list(root.rglob("*.xlsx")), [])

    def test_directory_batch_failure_leaves_no_partial_workbooks(self):
        root = Path(self.temp.name) / "failed-directory-export"
        with self.assertRaisesRegex(ValueError, "自定义模板不存在"):
            self.excel.export_all(str(root), {"teacher": "missing-template"}, layout="directories")
        self.assertEqual(list(root.rglob("*.xlsx")), [])

    def test_custom_master_template_uses_class_time_matrix(self):
        source = Path(self.temp.name) / "master-template.xlsx"
        workbook = Workbook()
        worksheet = workbook.active
        worksheet.title = "总表"
        worksheet["A1"] = "学期"
        worksheet["B3"] = "数据锚点"
        workbook.save(source)
        imported = self.excel.import_export_template(str(source), "all")
        template = imported["template"]
        template["mapping"]["sheetName"] = "总表"
        template["mapping"]["fields"]["term_title"] = "A1"
        template["mapping"]["grid"]["anchor"] = "B3"
        self.excel.save_export_template(template)

        preview = self.excel.preview_template(template["id"], render_data=True)
        self.assertEqual(preview["cells"][2][1]["value"], "七（1）班")
        result = self.excel.export("all", self.temp.name, template["id"])
        rendered = load_workbook(result["paths"][0])
        self.assertEqual(rendered["全校"]["B3"].value, "七（1）班")

    def test_protected_export_template_cannot_be_activated(self):
        source = Path(self.temp.name) / "protected.xlsx"
        workbook = Workbook()
        workbook.active.title = "课表模板"
        workbook.active.protection.sheet = True
        workbook.save(source)
        imported = self.excel.import_export_template(str(source), "class")
        with self.assertRaisesRegex(ValueError, "取消保护"):
            self.excel.save_export_template(imported["template"])

    def test_template_copy_and_current_filter_export(self):
        source = Path(self.temp.name) / "class-template.xlsx"
        workbook = Workbook()
        workbook.active.title = "课表模板"
        workbook.save(source)
        imported = self.excel.import_export_template(str(source), "class")
        copied = self.excel.copy_export_template(imported["template"]["id"])
        self.assertIn("副本", copied["template"]["name"])
        class_id = self.db.classes()[0]["id"]
        result = self.excel.export("current", self.temp.name, None, {"view": "class", "entityId": class_id})
        rendered = load_workbook(result["paths"][0])
        self.assertEqual(len(rendered.sheetnames), 1)


if __name__ == "__main__":
    unittest.main()
