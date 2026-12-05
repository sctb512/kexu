from __future__ import annotations

import json
import shutil
import sys
import time
from collections import Counter, defaultdict
from pathlib import Path
from typing import Any

from openpyxl import Workbook, load_workbook


BACKEND_DIR = Path(__file__).resolve().parent
PROJECT_DIR = BACKEND_DIR.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from service import KexuService  # noqa: E402


FIXTURE_ROOT = PROJECT_DIR / "outputs" / "acceptance-20260826"
OUTPUT_ROOT = PROJECT_DIR / "outputs" / "acceptance-20260828"
SOURCE_INPUT_PATH = FIXTURE_ROOT / "input" / "明德学校-2026秋-排课模拟数据.xlsx"
SOURCE_TEMPLATE_DIR = FIXTURE_ROOT / "templates"
DEFAULT_EXPORT_DIR = OUTPUT_ROOT / "default-exports"
CUSTOM_EXPORT_DIR = OUTPUT_ROOT / "custom-exports"
BATCH_DEFAULT_EXPORT_DIR = OUTPUT_ROOT / "batch-default-exports"
BATCH_CUSTOM_EXPORT_DIR = OUTPUT_ROOT / "batch-custom-exports"
BATCH_DIRECTORY_EXPORT_DIR = OUTPUT_ROOT / "batch-directory-exports"
EVIDENCE_DIR = OUTPUT_ROOT / "evidence"
DATABASE_PATH = EVIDENCE_DIR / "acceptance.sqlite3"
RUNTIME_TEMPLATE_DIR = EVIDENCE_DIR / "runtime-templates"
BACKUP_PATH = EVIDENCE_DIR / "明德学校-完整备份.paike-backup"
RESULT_PATH = EVIDENCE_DIR / "acceptance-results.json"
COMPACT_INPUT_PATH = EVIDENCE_DIR / "明德学校-2026秋-精简导入模板.xlsx"


def check(condition: bool, message: str) -> None:
    if not condition:
        raise AssertionError(message)


def build_compact_acceptance_input() -> Path:
    """Convert the historical fixture into the names-only combined template."""
    source = load_workbook(SOURCE_INPUT_PATH, data_only=False)
    teachers_sheet = source["教师"]
    assignments_sheet = source["任课安排"]
    classes_sheet = source["年级班级"]
    unavailable_sheet = source["禁排时段"] if "禁排时段" in source.sheetnames else None
    teacher_headers = [str(cell.value or "").strip() for cell in teachers_sheet[1]]
    assignment_headers = [str(cell.value or "").strip() for cell in assignments_sheet[1]]
    class_headers = [str(cell.value or "").strip() for cell in classes_sheet[1]]
    teachers = {
        str(row.get("教师代码", "") or "").strip(): row
        for row in (
            {teacher_headers[index]: value for index, value in enumerate(values) if index < len(teacher_headers)}
            for values in teachers_sheet.iter_rows(min_row=2, values_only=True)
        )
        if str(row.get("教师代码", "") or "").strip()
    }
    extra_unavailable: dict[str, list[str]] = defaultdict(list)
    if unavailable_sheet:
        unavailable_headers = [str(cell.value or "").strip() for cell in unavailable_sheet[1]]
        for values in unavailable_sheet.iter_rows(min_row=2, values_only=True):
            row = {unavailable_headers[index]: value for index, value in enumerate(values) if index < len(unavailable_headers)}
            object_type = str(row.get("对象类型", "") or "").strip()
            object_code = str(row.get("对象代码", "") or "").strip()
            day = str(row.get("星期", "") or "").strip()
            period = str(row.get("课节", "") or "").strip()
            if object_type == "教师" and object_code and day and period:
                extra_unavailable[object_code].append(f"{day}:{period}")

    class_rows = []
    for values in classes_sheet.iter_rows(min_row=2, values_only=True):
        row = {class_headers[index]: value for index, value in enumerate(values) if index < len(class_headers)}
        code = str(row.get("班级代码", "") or "").strip()
        grade = str(row.get("年级", "") or "").strip()
        name = str(row.get("班级名称", "") or "").strip()
        if code and grade and name:
            class_rows.append({"code": code, "grade": grade, "name": name})
    class_by_code = {item["code"]: item for item in class_rows}
    classes_by_grade: dict[str, list[str]] = defaultdict(list)
    for item in class_rows:
        classes_by_grade[item["grade"]].append(item["name"])

    settings_sheet = source["学期设置"]
    school_name = settings_sheet.cell(2, 1).value
    term_title = settings_sheet.cell(2, 2).value
    combined_rows: list[list[Any]] = []
    for values in assignments_sheet.iter_rows(min_row=2, values_only=True):
        assignment = {assignment_headers[index]: value for index, value in enumerate(values) if index < len(assignment_headers)}
        if not any(value is not None and str(value).strip() for value in values):
            continue
        teacher_code = str(assignment.get("教师代码", "") or "").strip()
        class_code = str(assignment.get("班级代码", "") or "").strip()
        teacher = teachers.get(teacher_code, {})
        class_item = class_by_code.get(class_code, {})
        teacher_unavailable = [
            str(teacher.get("不可排时段", "") or "").strip(),
            *extra_unavailable.get(teacher_code, []),
        ]
        combined_rows.append(
            [
                assignment.get("年级") or class_item.get("grade"),
                class_item.get("name"),
                assignment.get("科目"),
                assignment.get("每周课时"),
                teacher.get("姓名"),
                ";".join(value for value in teacher_unavailable if value),
            ]
        )

    workbook = Workbook()
    settings = workbook.active
    settings.title = "学期设置"
    settings["A3"] = "学校与学期"
    settings.append(["字段", "填写内容", "说明"])
    settings.append(["学校名称", school_name, "显示在导出课表中"])
    settings.append(["课表抬头名称", f"{school_name}课程表", "课表标题"])
    settings.append(["学期", term_title, "当前学期"])
    settings["A9"] = "各年级每天课节数"
    settings.append(["年级", "上午节数", "下午节数"])
    for grade in classes_by_grade:
        settings.append([grade, 4, 3])
    daily_row = settings.max_row + 2
    settings.cell(daily_row, 1, "每日作息基础")
    settings.append(["字段", "填写内容", "说明"])
    for values in (
        ["每节课分钟", 40, ""],
        ["上午第一节正式开始", "08:10", ""],
        ["下午第一节正式开始", "13:35", ""],
    ):
        settings.append(values)
    events_row = settings.max_row + 2
    settings.cell(events_row, 1, "课前与课间安排（可多行）")
    settings.append(["添加在", "时长（分钟）", "名称/备注", "填写说明"])
    for event in (
        ["上午第1节前", 10, "预备", ""],
        ["上午第2节前", 15, "眼保健操", ""],
        ["上午第3节前", 30, "大课间", ""],
        ["上午第4节前", 15, "课间休息", ""],
        ["下午第1节前", 10, "预备", ""],
        ["下午第2节前", 15, "眼保健操", ""],
        ["下午第3节前", 15, "课间休息", ""],
    ):
        settings.append(event)
    combined = workbook.create_sheet("课程与任课")
    combined["A1"] = "课程与任课"
    combined["A2"] = "每个班级、每个科目填写一行"
    for column, value in enumerate(["年级", "班级名称", "科目", "每周课时", "教师姓名", "教师不可排时段（选填）"], start=1):
        combined.cell(4, column, value)
    for row in combined_rows:
        combined.append(row)
    COMPACT_INPUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    workbook.save(COMPACT_INPUT_PATH)
    workbook.close()
    source.close()
    return COMPACT_INPUT_PATH


def slot_set(items: list[dict[str, Any]]) -> set[tuple[int, int]]:
    return {(int(item["day"]), int(item["period"])) for item in items}


def verify_schedule(service: KexuService) -> dict[str, Any]:
    db = service.db
    entries = db.entries()
    classes = {item["id"]: item for item in db.classes()}
    teachers = {item["id"]: item for item in db.teachers()}
    resources = {item["id"]: item for item in db.resources()}
    assignments = [dict(row) for row in db.conn.execute("SELECT * FROM assignments")]

    expected_by_class_subject = Counter(
        {(item["class_id"], item["subject"]): int(item["weekly_hours"]) for item in assignments}
    )
    actual_by_class_subject = Counter((item["classId"], item["subject"]) for item in entries)
    check(expected_by_class_subject == actual_by_class_subject, "每门课程周课时未准确满足")

    class_slots: set[tuple[str, int, int]] = set()
    teacher_slots: set[tuple[str, int, int]] = set()
    resource_slots: set[tuple[str, int, int]] = set()
    teacher_daily: Counter[tuple[str, int]] = Counter()
    unavailable_violations = 0
    boundary_violations = 0
    for entry in entries:
        class_key = (entry["classId"], entry["day"], entry["period"])
        teacher_key = (entry["teacherId"], entry["day"], entry["period"])
        resource_key = (entry.get("resourceId"), entry["day"], entry["period"])
        check(class_key not in class_slots, f"班级时段冲突：{class_key}")
        check(teacher_key not in teacher_slots, f"教师时段冲突：{teacher_key}")
        if entry.get("resourceId"):
            check(resource_key not in resource_slots, f"资源时段冲突：{resource_key}")
            resource_slots.add(resource_key)
        class_slots.add(class_key)
        teacher_slots.add(teacher_key)
        teacher_daily[(entry["teacherId"], entry["day"])] += 1

        slot = (entry["day"], entry["period"])
        if slot in slot_set(teachers[entry["teacherId"]]["unavailable"]):
            unavailable_violations += 1
        if slot in slot_set(classes[entry["classId"]]["unavailable"]):
            unavailable_violations += 1
        if entry.get("resourceId") and slot in slot_set(resources[entry["resourceId"]]["unavailable"]):
            unavailable_violations += 1
        allowed_periods = db.available_periods_for_grade(classes[entry["classId"]]["grade"])
        if entry["period"] not in allowed_periods:
            boundary_violations += 1

    max_teacher_day = max(teacher_daily.values(), default=0)
    check(max_teacher_day <= 3, f"教师单日课时超过 3 节：{max_teacher_day}")
    check(unavailable_violations == 0, f"发现 {unavailable_violations} 个禁排时段违规")
    check(boundary_violations == 0, f"发现 {boundary_violations} 个作息边界违规")
    quality = db.quality()
    check(quality["hardConflicts"] == 0, f"质量检查发现硬冲突：{quality['hardConflicts']}")
    check(quality["scheduled"] == quality["total"] == len(entries), "排课完成数与总课时不一致")
    return {
        "entries": len(entries),
        "classCollisions": 0,
        "teacherCollisions": 0,
        "resourceCollisions": 0,
        "unavailableViolations": unavailable_violations,
        "periodBoundaryViolations": boundary_violations,
        "maxTeacherLessonsPerDay": max_teacher_day,
        "quality": quality,
    }


def find_legal_swap(service: KexuService) -> dict[str, Any]:
    db = service.db
    class_by_id = {item["id"]: item for item in db.classes()}
    entries = db.entries()
    occupied_by_class: dict[str, set[tuple[int, int]]] = defaultdict(set)
    for item in entries:
        occupied_by_class[item["classId"]].add((item["day"], item["period"]))

    for source in entries:
        class_item = class_by_id[source["classId"]]
        allowed_periods = db.available_periods_for_grade(class_item["grade"])
        banned = slot_set(class_item["unavailable"])
        for day in range(5):
            for period in allowed_periods:
                destination = (day, period)
                if destination in occupied_by_class[source["classId"]] or destination in banned:
                    continue
                if source["subject"] in {"语文", "数学", "英语"} and period > 4:
                    continue
                preview = db.swap_preview(source["id"], None, day, period)
                balance_delta = next(
                    (item for item in preview["qualityDelta"] if item["label"] == "教师不利时段均匀度"), {}
                )
                morning_delta = next(
                    (item for item in preview["qualityDelta"] if item["label"] == "语数外上午比例"), {}
                )
                soft_delta = next(
                    (item for item in preview["qualityDelta"] if item["label"] == "软规则满足度"), {}
                )
                morning_not_worse = int(str(morning_delta.get("after", "0")).rstrip("%")) >= int(
                    str(morning_delta.get("before", "0")).rstrip("%")
                )
                if (
                    preview["valid"]
                    and balance_delta.get("positive", False)
                    and soft_delta.get("positive", False)
                    and morning_not_worse
                ):
                    before_quality = db.quality()
                    committed = db.swap_commit(source["id"], None, day, period)
                    moved = next(item for item in db.entries() if item["id"] == source["id"])
                    check((moved["day"], moved["period"]) == destination, "联动调课未写入目标空格")
                    check(committed["quality"]["hardConflicts"] == 0, "调课提交后出现硬冲突")

                    undo_data = db.undo()
                    undone = next(item for item in db.entries() if item["id"] == source["id"])
                    check((undone["day"], undone["period"]) == (source["day"], source["period"]), "撤销未恢复原课节")
                    check(undo_data["quality"]["hardConflicts"] == 0, "撤销后出现硬冲突")

                    redo_data = db.redo()
                    redone = next(item for item in db.entries() if item["id"] == source["id"])
                    check((redone["day"], redone["period"]) == destination, "恢复操作未重新应用调课")
                    check(redo_data["quality"]["hardConflicts"] == 0, "恢复操作后出现硬冲突")
                    return {
                        "source": {
                            "id": source["id"],
                            "subject": source["subject"],
                            "class": source["className"],
                            "teacher": source["teacherName"],
                            "resource": source.get("resourceName"),
                            "from": {"day": source["day"], "period": source["period"]},
                            "to": {"day": day, "period": period},
                        },
                        "previewValid": preview["valid"],
                        "impacts": preview["impacts"],
                        "qualityDelta": preview["qualityDelta"],
                        "hardConflictsBefore": before_quality["hardConflicts"],
                        "hardConflictsAfter": redo_data["quality"]["hardConflicts"],
                        "undoVerified": True,
                        "redoVerified": True,
                    }
    raise AssertionError("未找到合法的空格调课目标")


def configure_and_export_templates(service: KexuService) -> dict[str, Any]:
    template_files = {
        "all": SOURCE_TEMPLATE_DIR / "全校总课表模板.xlsx",
        "class": SOURCE_TEMPLATE_DIR / "班级课表模板.xlsx",
        "teacher": SOURCE_TEMPLATE_DIR / "教师课表模板.xlsx",
        "classroom": SOURCE_TEMPLATE_DIR / "教室课表模板.xlsx",
        "venue": SOURCE_TEMPLATE_DIR / "场地课表模板.xlsx",
    }
    results: dict[str, Any] = {}
    for export_type, template_path in template_files.items():
        imported = service.excel.import_export_template(str(template_path), export_type)
        template = imported["template"]
        mapping = template["mapping"]
        mapping.update(
            {
                "sheetName": imported["preview"]["selectedSheet"],
                "fields": {
                    "school_name": "A1",
                    "term_title": "A2",
                    "schedule_title": "A3",
                    "entity_name": "A4",
                },
                "grid": {
                    "anchor": "B6",
                    "orientation": "days-columns",
                    "cellFormat": "subject-teacher" if export_type != "teacher" else "subject-class-room",
                },
                "cloneStrategy": "single" if export_type == "all" else "sheet-per-entity",
                "sheetNamePattern": "{对象名称}",
                "fileNamePattern": f"明德-{{课表类型}}-自定义.xlsx",
            }
        )
        template.update({"name": f"明德{template['name']}", "active": True, "mapping": mapping})
        saved = service.excel.save_export_template(template)
        check(any(item["id"] == template["id"] for item in saved), "模板保存后未出现在模板列表")
        real_preview = service.excel.preview_template(template["id"], mapping["sheetName"], True)
        check(not real_preview["warnings"], f"模板真实数据预览存在警告：{real_preview['warnings']}")
        exported = service.excel.export(export_type, str(CUSTOM_EXPORT_DIR), template["id"])
        output = Path(exported["paths"][0])
        check(output.exists() and output.stat().st_size > 0, f"自定义模板导出失败：{output}")
        results[export_type] = {
            "templateId": template["id"],
            "template": str(template_path),
            "output": str(output),
            "previewSheets": real_preview["sheetNames"],
            "warnings": real_preview["warnings"],
        }
    return results


def main() -> None:
    EVIDENCE_DIR.mkdir(parents=True, exist_ok=True)
    for directory in (
        DEFAULT_EXPORT_DIR,
        CUSTOM_EXPORT_DIR,
        BATCH_DEFAULT_EXPORT_DIR,
        BATCH_CUSTOM_EXPORT_DIR,
        BATCH_DIRECTORY_EXPORT_DIR,
        RUNTIME_TEMPLATE_DIR,
    ):
        shutil.rmtree(directory, ignore_errors=True)
        directory.mkdir(parents=True, exist_ok=True)
    DATABASE_PATH.unlink(missing_ok=True)
    BACKUP_PATH.unlink(missing_ok=True)
    RESULT_PATH.unlink(missing_ok=True)
    COMPACT_INPUT_PATH.unlink(missing_ok=True)

    input_path = build_compact_acceptance_input()
    service = KexuService(str(DATABASE_PATH), str(RUNTIME_TEMPLATE_DIR))
    validation = service.excel.validate_import(str(input_path))
    validation_counts = Counter(item["status"] for item in validation["rows"])
    check(validation_counts["error"] == 0, "模拟数据导入校验包含错误")
    check(validation["diff"]["isInitialImport"], "空数据库首次导入应标记为首次导入")
    check(validation["diff"]["summary"]["added"] > 0, "首次导入差异未列出新增数据")
    imported = service.excel.commit_import()
    assignment_count = service.db.conn.execute("SELECT COUNT(*) FROM assignments").fetchone()[0]
    weekly_lessons = service.db.conn.execute("SELECT SUM(weekly_hours) FROM assignments").fetchone()[0]
    check(len(imported["classes"]) == 18, "导入班级数量错误")
    check(len(imported["teachers"]) == 44, "导入教师数量错误")
    check(len(imported["resources"]) == 0, "默认无教室模板不应导入资源")
    check(assignment_count == 214 and weekly_lessons == 558, "任课安排数量或周课时总数错误")
    check(any(item["unavailable"] for item in imported["teachers"]), "教师禁排时段未导入")
    check(imported["periodConfig"]["times"][0]["label"] == "08:10–08:50", "上午首节时间错误")
    check(imported["periodConfig"]["times"][4]["label"] == "13:35–14:15", "下午首节时间错误")

    service.db.update_settings(
        {
            "schoolName": "明德实验学校",
            "termTitle": "2026年秋季学期",
            "scheduleTitle": "明德实验学校课程表",
            "bellSchedule": imported["bellSchedule"],
            "gradePeriods": imported["periodConfig"]["byGrade"],
        }
    )
    rules = service.db.rules()
    for rule in rules:
        if rule["id"] in {"core_morning", "unpopular_balance", "daily_balance", "subject_spread"}:
            rule["enabled"] = True
            rule["weight"] = "high" if rule["id"] in {"core_morning", "daily_balance"} else "medium"
    service.db.update_rules(rules, ["语文", "数学", "英语"])

    solve_started = time.monotonic()
    solve_result = service.solve("quick")
    solve_seconds = round(time.monotonic() - solve_started, 3)
    check(solve_result["status"] in {"optimal", "feasible"}, f"快速排课失败：{solve_result}")
    schedule_validation = verify_schedule(service)
    check(solve_seconds < 60, f"快速排课超过 60 秒：{solve_seconds}")

    optimize_started = time.monotonic()
    optimize_result = service.solve("optimize")
    optimize_seconds = round(time.monotonic() - optimize_started, 3)
    check(optimize_result["status"] in {"optimal", "feasible"}, f"深度优化失败：{optimize_result}")
    optimization_validation = verify_schedule(service)
    check(optimize_seconds < 180, f"深度优化超过 3 分钟：{optimize_seconds}")
    check(
        optimization_validation["quality"]["softScore"] >= schedule_validation["quality"]["softScore"],
        "深度优化后的软规则满足度低于快速方案",
    )
    teacher_warning = next(
        (item for item in optimization_validation["quality"]["warnings"] if item.get("teacherId")),
        None,
    )
    suggestions = service.db.swap_suggestions(
        teacher_id=teacher_warning.get("teacherId") if teacher_warning else None,
        warning_id=teacher_warning.get("id") if teacher_warning else "w-core",
        limit=6,
    )
    check(suggestions, "优化提醒未生成合法调课建议")
    check(all(item["preview"]["valid"] for item in suggestions), "调课建议包含违反硬规则的目标")
    swap_result = find_legal_swap(service)
    post_swap_validation = verify_schedule(service)

    default_results: dict[str, str] = {}
    for export_type in ("all", "class", "teacher", "classroom", "venue"):
        exported = service.excel.export(export_type, str(DEFAULT_EXPORT_DIR))
        output = Path(exported["paths"][0])
        check(output.exists() and output.stat().st_size > 0, f"默认导出失败：{output}")
        default_results[export_type] = str(output)

    first_teacher_id = service.db.teachers()[0]["id"]
    current_export = service.excel.export(
        "current", str(DEFAULT_EXPORT_DIR), context={"view": "teacher", "entityId": first_teacher_id}
    )
    current_path = Path(current_export["paths"][0])
    check(current_path.exists() and current_path.stat().st_size > 0, "当前筛选教师课表导出失败")

    custom_results = configure_and_export_templates(service)
    batch_default = service.excel.export_all(str(BATCH_DEFAULT_EXPORT_DIR))
    batch_custom = service.excel.export_all(
        str(BATCH_CUSTOM_EXPORT_DIR),
        {export_type: item["templateId"] for export_type, item in custom_results.items()},
    )
    batch_directories = service.excel.export_all(
        str(BATCH_DIRECTORY_EXPORT_DIR),
        layout="directories",
    )
    batch_omit_empty = service.excel.export_all(
        str(BATCH_DEFAULT_EXPORT_DIR / "omit-empty"),
        include_empty_types=False,
    )
    for batch_result in (batch_default, batch_custom):
        check(batch_result["layout"] == "workbook", "一键导出默认方式不是单工作簿")
        check(len(batch_result["paths"]) == 1, "一键导出未生成单个 Excel 文件")
        check(batch_result["sheetCount"] >= 5, "一键导出的工作表数量不足")
        for output_path in batch_result["paths"]:
            output = Path(output_path)
            check(output.exists() and output.stat().st_size > 0, f"一键导出失败：{output}")
    check(batch_directories["layout"] == "directories", "分类目录导出方式未生效")
    check(len(batch_directories["paths"]) == 5, "分类目录导出未生成五类 Excel 文件")
    check(len(batch_directories["directories"]) == 5, "分类目录导出未生成五类子目录")
    for output_path in batch_directories["paths"]:
        output = Path(output_path)
        check(output.exists() and output.stat().st_size > 0, f"分类目录导出失败：{output}")
    check(batch_omit_empty["omittedTypes"] == ["教室课表", "场地课表"], "无资源批量导出未省略空类型")
    check(not any(name.startswith("教室-") or name.startswith("场地-") for name in batch_omit_empty["sheetNames"]), "省略空类型后仍生成占位工作表")
    service.backup_export(str(BACKUP_PATH))
    check(BACKUP_PATH.exists() and BACKUP_PATH.stat().st_size > 0, "备份文件未生成")
    service.db.update_settings(
        {
            "schoolName": "临时修改名称",
            "termTitle": "临时学期",
            "scheduleTitle": "临时课程表",
            "gradePeriods": [
                {**item, "afternoon": max(0, item["afternoon"] - 1)}
                for item in service.db.grade_periods()
            ],
        }
    )
    restored = service.backup_restore(str(BACKUP_PATH))
    check(restored["data"]["schoolName"] == "明德实验学校", "备份恢复未还原学校名称")
    check(all(item["total"] == 7 for item in restored["data"]["periodConfig"]["byGrade"]), "备份恢复未还原作息")
    check(len(restored["data"]["templates"]) == 5, "备份恢复未还原模板及映射")
    restored_validation = verify_schedule(service)

    results = {
        "status": "PASS",
        "generatedAt": time.strftime("%Y-%m-%d %H:%M:%S"),
        "input": {
            "path": str(input_path),
            "validation": dict(validation_counts),
            "classes": len(imported["classes"]),
            "teachers": len(imported["teachers"]),
            "resources": len(imported["resources"]),
            "assignments": assignment_count,
            "weeklyLessons": weekly_lessons,
        },
        "solve": {
            "status": solve_result["status"],
            "elapsedMsReported": solve_result["elapsedMs"],
            "elapsedSecondsMeasured": solve_seconds,
            "messages": solve_result["messages"],
            "validation": schedule_validation,
        },
        "optimization": {
            "status": optimize_result["status"],
            "elapsedMsReported": optimize_result["elapsedMs"],
            "elapsedSecondsMeasured": optimize_seconds,
            "messages": optimize_result["messages"],
            "validation": optimization_validation,
            "scoreImprovement": optimization_validation["quality"]["softScore"] - schedule_validation["quality"]["softScore"],
        },
        "swapSuggestions": {
            "warning": teacher_warning,
            "count": len(suggestions),
            "allHardRuleSafe": all(item["preview"]["valid"] for item in suggestions),
            "top": suggestions[:3],
        },
        "swap": swap_result,
        "postSwapValidation": post_swap_validation,
        "defaultExports": default_results,
        "currentFilteredExport": str(current_path),
        "customExports": custom_results,
        "batchExports": {
            "default": batch_default,
            "custom": batch_custom,
            "directories": batch_directories,
            "omitEmpty": batch_omit_empty,
        },
        "backup": {
            "path": str(BACKUP_PATH),
            "schoolRestored": restored["data"]["schoolName"],
            "periodConfigRestored": restored["data"]["periodConfig"],
            "templatesRestored": len(restored["data"]["templates"]),
            "scheduleValidation": restored_validation,
        },
        "operations": [item["action"] for item in service.db.operations(100)],
    }
    RESULT_PATH.write_text(json.dumps(results, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps(results, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
