from __future__ import annotations

import argparse
import json
import multiprocessing
import signal
import atexit
import shutil
import sqlite3
import sys
import tempfile
import traceback
from concurrent.futures import ThreadPoolExecutor
from threading import Lock
import zipfile
from pathlib import Path, PurePosixPath
from typing import Any

from database import Database
from excel_service import ExcelService


class KexuService:
    def __init__(self, db_path: str, template_dir: str):
        self.db = Database(db_path)
        self.excel = ExcelService(self.db, template_dir)
        self._workbench = None

    def dispatch(self, method: str, params: dict[str, Any]) -> Any:
        if method.startswith("workbench."):
            if self._workbench is None:
                from workbench import Workbench
                self._workbench = Workbench(self)
            actions = {
                "state": self._workbench.state,
                "saveDisplay": self._workbench.save_display,
                "loadDemo": self._workbench.load_demo,
                "openImport": self._workbench.open_import,
                "saveData": self._workbench.save_data,
                "generate": self._workbench.generate,
                "mutate": self._workbench.mutate_schedule,
                "targets": self._workbench.targets,
                "publish": self._workbench.publish,
            }
            return actions[method.split(".")[1]](**params)
        handlers = {
            "bootstrap.get": lambda: self.db.bootstrap(),
            "schedule.solve": lambda: self.solve(
                str(params.get("mode", "quick")), bool(params.get("previewCandidate", False))
            ),
            "schedule.acceptCandidate": lambda: self.accept_candidate(),
            "schedule.discardCandidate": lambda: self.discard_candidate(),
            "schedule.swapPreview": lambda: self.db.swap_preview(
                params["sourceId"], params.get("targetId"), params.get("targetDay"), params.get("targetPeriod")
            ),
            "schedule.swapSuggestions": lambda: self.db.swap_suggestions(
                params.get("teacherId"), params.get("warningId"), int(params.get("limit", 6))
            ),
            "schedule.swapCommit": lambda: self.db.swap_commit(
                params["sourceId"], params.get("targetId"), params.get("targetDay"), params.get("targetPeriod")
            ),
            "schedule.undo": lambda: self.db.undo(),
            "schedule.redo": lambda: self.db.redo(),
            "recovery.restore": lambda: self.db.restore_recovery_point(str(params.get("pointId", ""))),
            "rules.update": lambda: self.db.update_rules(params["rules"], params.get("coreSubjects")),
            "settings.update": lambda: self.db.update_settings(params),
            "workflow.updateMode": lambda: self.db.update_workflow_mode(str(params.get("mode", "modern"))),
            "teachers.update": lambda: self.db.update_teachers(params.get("teachers", [])),
            "classes.upsert": lambda: self.db.upsert_classes(params.get("classes", [])),
            "classes.delete": lambda: self.db.delete_class(str(params.get("classId", ""))),
            "curriculum.upsert": lambda: self.db.upsert_curriculum(params.get("items", [])),
            "curriculum.delete": lambda: self.db.delete_curriculum(str(params.get("curriculumId", ""))),
            "teachingPlan.upsert": lambda: self.db.upsert_teaching_plan(params.get("items", [])),
            "assignments.upsert": lambda: self.db.upsert_assignments(params.get("assignments", [])),
            "assignments.delete": lambda: self.db.delete_assignment(str(params.get("assignmentId", ""))),
            "excel.createImportTemplate": lambda: self.excel.create_import_template(params["filePath"], bool(params.get("includeResources"))),
            "excel.validateImport": lambda: self.excel.validate_import(params["filePath"]),
            "excel.commitImport": lambda: self.excel.commit_import(),
            "exportTemplate.import": lambda: self.excel.import_export_template(params["filePath"], params["exportType"]),
            "exportTemplate.preview": lambda: self.excel.preview_template(
                params["templateId"], params.get("sheetName"), bool(params.get("renderData", False))
            ),
            "exportTemplate.save": lambda: self.excel.save_export_template(params["template"]),
            "exportTemplate.copy": lambda: self.excel.copy_export_template(params["templateId"]),
            "exportTemplate.delete": lambda: self.excel.delete_export_template(params["templateId"]),
            "scheduleExport.run": lambda: self.excel.export(
                params["exportType"], params["directory"], params.get("templateId"), params.get("context")
            ),
            "scheduleExport.runAll": lambda: self.excel.export_all(
                params["directory"],
                params.get("templateIds"),
                str(params.get("layout", "workbook")),
                bool(params.get("includeEmptyTypes", True)),
            ),
            "backup.export": lambda: self.backup_export(params["filePath"]),
            "backup.restore": lambda: self.backup_restore(params["filePath"]),
        }
        if method not in handlers:
            raise ValueError(f"未知方法：{method}")
        return handlers[method]()

    def solve(self, mode: str = "quick", preview_candidate: bool = False) -> dict[str, Any]:
        # OR-Tools is imported lazily so the desktop window can open without
        # paying the native solver startup cost before the user requests a solve.
        from scheduler import solve_schedule

        self.db.clear_schedule_candidate()
        time_limit_seconds = 170 if mode == "optimize" else 35
        before_entries = self.db.entries()
        before_quality = self.db.quality(before_entries)
        result = solve_schedule(self.db, time_limit_seconds)
        if result["status"] in {"optimal", "feasible"}:
            if mode == "optimize" and before_entries and result["quality"]["softScore"] < before_quality["softScore"]:
                result["entries"] = before_entries
                result["quality"] = before_quality
                result["messages"] = [
                    f"深度优化候选未超过当前草稿，已保留原方案（软规则满足度 {before_quality['softScore']}%）"
                ]
                result["mode"] = mode
                return result
            if mode == "optimize" and preview_candidate and before_entries:
                result["candidate"] = True
                result["beforeQuality"] = before_quality
                result["messages"] = ["深度优化候选已生成，请比较各项指标后决定是否采用"]
                result["mode"] = mode
                result["detail"] = f"深度优化：硬冲突 0，软规则满足度 {result['quality']['softScore']}%"
                self.db.save_schedule_candidate(result)
                return result
            prefix = "深度优化" if mode == "optimize" else "快速排课"
            self.db.replace_schedule(result["entries"], f"{prefix}：{result['messages'][0]}")
            result["entries"] = self.db.entries()
            result["quality"] = self.db.quality()
        result["mode"] = mode
        return result

    def accept_candidate(self) -> dict[str, Any]:
        candidate = self.db.pending_schedule_candidate()
        if not candidate:
            raise ValueError("没有等待采用的优化候选")
        from collections import Counter
        entries = candidate.get("entries", [])
        expected = Counter()
        for assignment in self.db.assignments():
            expected[(assignment["classId"], assignment["subject"], assignment["teacherId"], assignment.get("resourceId"))] += assignment["weeklyHours"]
        actual = Counter((e.get("classId"), e.get("subject"), e.get("teacherId"), e.get("resourceId")) for e in entries)
        if actual != expected:
            raise ValueError("候选课表的课程数量或任课对应关系与基础数据不一致，请重新排课")
        if any(type(e.get("day")) is not int or e["day"] not in range(5) or type(e.get("period")) is not int for e in entries):
            raise ValueError("候选课表包含无效星期或课节，请重新排课")
        if self.db.quality(entries)["hardConflicts"]:
            raise ValueError("候选课表存在硬冲突，请重新排课")
        self.db.replace_schedule(entries, candidate.get("detail", "已采用深度优化候选"))
        return self.db.bootstrap()

    def discard_candidate(self) -> dict[str, Any]:
        self.db.clear_schedule_candidate()
        return {"discarded": True}

    def backup_export(self, file_path: str) -> dict[str, Any]:
        destination = Path(file_path)
        destination.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(prefix="kexu-backup-") as temp_dir:
            temp = Path(temp_dir)
            db_copy = temp / "kexu.sqlite3"
            target_conn = sqlite3.connect(db_copy)
            self.db.conn.backup(target_conn)
            target_conn.close()
            manifest = {
                "format": "kexu-backup",
                "version": 1,
                "schoolName": self.db.get_setting("school_name"),
                "termTitle": self.db.get_setting("term_title"),
            }
            (temp / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
            templates = temp / "templates"
            shutil.copytree(self.excel.template_dir, templates, dirs_exist_ok=True)
            with zipfile.ZipFile(destination, "w", zipfile.ZIP_DEFLATED) as archive:
                for item in temp.rglob("*"):
                    if item.is_file():
                        archive.write(item, item.relative_to(temp))
        self.db.add_operation("导出备份", f"已生成备份：{destination.name}", False, {})
        return {"cancelled": False, "path": str(destination)}

    def backup_restore(self, file_path: str) -> dict[str, Any]:
        source = Path(file_path)
        with tempfile.TemporaryDirectory(prefix="kexu-restore-") as temp_dir:
            temp = Path(temp_dir)
            with zipfile.ZipFile(source) as archive:
                if "manifest.json" not in archive.namelist() or "kexu.sqlite3" not in archive.namelist():
                    raise ValueError("不是有效的课序备份文件")
                for member in archive.infolist():
                    member_path = PurePosixPath(member.filename)
                    if member_path.is_absolute() or ".." in member_path.parts:
                        raise ValueError("备份文件包含不安全的路径")
                archive.extractall(temp)
            manifest = json.loads((temp / "manifest.json").read_text(encoding="utf-8"))
            if manifest.get("format") != "kexu-backup" or manifest.get("version") != 1:
                raise ValueError("备份版本不兼容")
            source_conn = sqlite3.connect(temp / "kexu.sqlite3")
            source_conn.backup(self.db.conn)
            source_conn.close()
            restored_templates = temp / "templates"
            if restored_templates.exists():
                shutil.rmtree(self.excel.template_dir, ignore_errors=True)
                self.excel.template_dir.mkdir(parents=True, exist_ok=True)
                shutil.copytree(restored_templates, self.excel.template_dir, dirs_exist_ok=True)
        self.db.add_operation("恢复备份", f"已恢复备份：{source.name}", False, {})
        return {"cancelled": False, "data": self.db.bootstrap()}


def main() -> None:
    # The Electron process always exchanges newline-delimited JSON as UTF-8.
    # Windows otherwise inherits a legacy console code page and fails as soon
    # as a school, teacher, class, or subject contains Chinese characters.
    for stream in (sys.stdin, sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8")

    parser = argparse.ArgumentParser(description="课序本地服务")
    parser.add_argument("--db", required=True)
    parser.add_argument("--templates", required=True)
    args = parser.parse_args()
    service = KexuService(args.db, args.templates)
    from solver_job import SolverJob
    solver_job = SolverJob(service)
    atexit.register(solver_job.cancel)

    def terminate(_signum, _frame):
        solver_job.cancel()
        raise SystemExit(0)

    signal.signal(signal.SIGTERM, terminate)
    output_lock = Lock()

    def respond(request, worker):
        try:
            method = request["method"]
            if method == "workbench.startSolve":
                result = solver_job.start(request.get("params", {}))
            elif method == "workbench.solveProgress":
                result = solver_job.poll()
            elif method == "workbench.cancelSolve":
                result = solver_job.cancel()
            else:
                if method == "workbench.mutate" and request.get("params", {}).get("action") == "accept":
                    solver_job.poll()
                    solver_job.cancel()
                result = worker.dispatch(method, request.get("params", {}))
            response = {"id": request["id"], "result": result}
        except Exception as error:  # service boundary: convert to JSON-RPC error
            traceback.print_exc(file=sys.stderr)
            response = {"id": request.get("id"), "error": {"message": str(error), "type": type(error).__name__}}
        with output_lock:
            print(json.dumps(response, ensure_ascii=False), flush=True)

    def publish(request):
        try:
            worker = KexuService(args.db, args.templates)
        except Exception as error:
            with output_lock:
                print(json.dumps({"id": request["id"], "error": {"message": str(error)}}, ensure_ascii=False), flush=True)
            return
        try:
            respond(request, worker)
        finally:
            worker.db.close()

    with ThreadPoolExecutor(max_workers=1, thread_name_prefix="workbook") as exports:
        for line in sys.stdin:
            if not line.strip():
                continue
            request = json.loads(line)
            if request["method"] == "workbench.publish":
                exports.submit(publish, request)
            else:
                respond(request, service)
    solver_job.cancel()


if __name__ == "__main__":
    multiprocessing.freeze_support()
    main()
