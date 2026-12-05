from __future__ import annotations

import json
import sys
from collections import Counter
from pathlib import Path


BACKEND_DIR = Path(__file__).resolve().parent
PROJECT_DIR = BACKEND_DIR.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from openpyxl import load_workbook  # noqa: E402
from service import KexuService  # noqa: E402


OUTPUT_ROOT = PROJECT_DIR / "outputs" / "no-classroom-20260828"
RUNTIME_DIR = OUTPUT_ROOT / "runtime"
DATABASE_PATH = RUNTIME_DIR / "no-classroom.sqlite3"
TEMPLATE_DIR = RUNTIME_DIR / "templates"
RESULT_PATH = RUNTIME_DIR / "acceptance-results.json"
GENERATED_TEMPLATE_PATH = RUNTIME_DIR / "课序-排课数据模板-无代码无教室验证.xlsx"


def check(condition: bool, message: str) -> None:
    if not condition:
        raise AssertionError(message)


def main() -> None:
    RUNTIME_DIR.mkdir(parents=True, exist_ok=True)
    for suffix in ("", "-wal", "-shm"):
        (Path(f"{DATABASE_PATH}{suffix}")).unlink(missing_ok=True)

    service = KexuService(str(DATABASE_PATH), str(TEMPLATE_DIR))
    try:
        service.dispatch("excel.createImportTemplate", {"filePath": str(GENERATED_TEMPLATE_PATH)})
        generated_template = load_workbook(GENERATED_TEMPLATE_PATH, data_only=False)
        try:
            check(generated_template.sheetnames == ["学期设置", "课程与任课"], "软件下载模板应只包含两张工作表")
            check("教室场地" not in generated_template.sheetnames, "默认模板不应包含教室场地 Sheet")
            check("年级课程" not in generated_template.sheetnames, "年级课程不应单独拆 Sheet")
            check("教师任课" not in generated_template.sheetnames, "教师任课不应单独拆 Sheet")
            check("课程与任课" in generated_template.sheetnames, "应包含合并后的课程与任课 Sheet")
            headers = {cell.value for sheet in generated_template.worksheets for row in sheet for cell in row if cell.value}
            check(not headers.intersection({"教师代码", "班级代码", "班主任", "默认教室", "资源代码"}), "模板不应出现代码、班主任或教室字段")
        finally:
            generated_template.close()
        generated_template_validation = service.dispatch(
            "excel.validateImport", {"filePath": str(GENERATED_TEMPLATE_PATH)}
        )
        check(
            not any(row["status"] == "error" for row in generated_template_validation["rows"]),
            "软件下载模板自身应可通过导入校验",
        )

        imported = service.dispatch("excel.commitImport", {})
        check(len(imported["classes"]) == 2, "应导入 2 个班级")
        check(len(imported["teachers"]) == 2, "应导入 2 名教师")
        check(len(imported["gradeCurriculum"]) == 1, "应导入 1 条年级课程")
        check(len(imported["assignments"]) == 2, "应导入 2 条任课关系")
        check(imported["resources"] == [], "无教室版本不应生成教室或场地资源")
        check(all(not item.get("classroom") for item in imported["classes"]), "默认教室应全部为空")
        check(all(not item.get("resourceId") for item in imported["assignments"]), "任课资源代码应全部为空")

        solved = service.dispatch("schedule.solve", {"mode": "quick"})
        check(solved["status"] in {"optimal", "feasible"}, f"自动排课失败：{solved['messages']}")
        entries = solved["entries"]
        check(len(entries) == 10, f"应排出 10 节课，实际为 {len(entries)}")
        check(solved["quality"]["hardConflicts"] == 0, "硬冲突必须为 0")
        check(all(not item.get("resourceId") for item in entries), "排课结果不应出现教室或场地资源")

        teacher_daily = Counter((item["teacherId"], item["day"]) for item in entries)
        max_teacher_daily = max(teacher_daily.values(), default=0)
        check(max_teacher_daily <= 3, f"教师单日正课超过 3 节：{max_teacher_daily}")

        exported = service.dispatch("scheduleExport.runAll", {"directory": str(RUNTIME_DIR), "layout": "workbook"})
        check(len(exported["paths"]) == 1, "一键导出应生成一个工作簿")
        export_path = Path(exported["paths"][0])
        workbook = load_workbook(export_path, read_only=True, data_only=False)
        try:
            check("全校总课表" in workbook.sheetnames, "缺少全校总课表")
            check(sum(name.startswith("班级-") for name in workbook.sheetnames) == 2, "班级课表数量不正确")
            check(sum(name.startswith("教师-") for name in workbook.sheetnames) == 2, "教师课表数量不正确")
            check("教室-暂无数据" in workbook.sheetnames, "无教室版本应明确显示教室暂无数据")
            check("场地-暂无数据" in workbook.sheetnames, "无场地版本应明确显示场地暂无数据")
            check(workbook["教室-暂无数据"]["A1"].value == "暂无可导出的课表数据", "教室暂无数据提示不正确")
            check(workbook["场地-暂无数据"]["A1"].value == "暂无可导出的课表数据", "场地暂无数据提示不正确")
            sheet_names = list(workbook.sheetnames)
        finally:
            workbook.close()

        result = {
            "status": "PASS",
            "generatedTemplate": {
                "path": str(GENERATED_TEMPLATE_PATH),
                "sheetCount": 2,
                "namesOnly": True,
                "classroomSheetIncluded": False,
                "prefilledResources": 0,
            },
            "input": str(GENERATED_TEMPLATE_PATH),
            "import": {
                "classes": len(imported["classes"]),
                "teachers": len(imported["teachers"]),
                "gradeCurriculum": len(imported["gradeCurriculum"]),
                "assignments": len(imported["assignments"]),
                "resources": len(imported["resources"]),
            },
            "schedule": {
                "status": solved["status"],
                "entries": len(entries),
                "hardConflicts": solved["quality"]["hardConflicts"],
                "softScore": solved["quality"]["softScore"],
                "maxTeacherLessonsPerDay": max_teacher_daily,
                "resourceAssignments": sum(bool(item.get("resourceId")) for item in entries),
            },
            "export": {
                "path": str(export_path),
                "sheetCount": len(sheet_names),
                "sheetNames": sheet_names,
            },
        }
        RESULT_PATH.write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
        print(json.dumps(result, ensure_ascii=False, indent=2))
    finally:
        service.db.close()


if __name__ == "__main__":
    main()
