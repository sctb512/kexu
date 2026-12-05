"""A cancellable solver process, independent of workbook tasks."""
from __future__ import annotations

import json
import multiprocessing
import os
import tempfile
from pathlib import Path


def write_result(path, value):
    temporary = str(path) + ".tmp"
    Path(temporary).write_text(json.dumps(value, ensure_ascii=False), encoding="utf-8")
    os.replace(temporary, path)


def run_solver(db, templates, params, progress_path, result_path):
    from service import KexuService
    service = KexuService(db, templates)
    try:
        from workbench import Workbench
        workbench = Workbench(service)
        result = workbench.generate(**params, on_progress=lambda value: write_result(progress_path, value))
        write_result(result_path, {"candidate": result})
    except Exception as error:
        write_result(result_path, {"error": str(error)})
    finally:
        service.db.close()


class SolverJob:
    def __init__(self, service):
        self.service = service
        self.process = None
        self.folder = None
        self.fingerprint = None
        self.last_progress = None

    def start(self, params):
        self.cancel()
        self.folder = tempfile.TemporaryDirectory(prefix="kexu-solver-")
        root = Path(self.folder.name)
        self.service.db.update_rules(params["rules"], params["subjects"])
        self.service.db.clear_schedule_candidate()
        self.fingerprint = self.service.db.schedule_fingerprint()
        self.last_progress = None
        self.process = multiprocessing.get_context("spawn").Process(
            target=run_solver,
            args=(str(self.service.db.path), str(self.service.excel.template_dir), params,
                  str(root / "progress.json"), str(root / "result.json")),
        )
        self.process.start()
        return {"running": True, "candidate": None}

    def poll(self):
        if not self.process:
            return {"running": False, "candidate": None}
        if self.fingerprint != self.service.db.schedule_fingerprint():
            self.cancel()
            return {"running": False, "error": "排课输入已变化，请重新生成"}
        root = Path(self.folder.name)
        running = self.process.is_alive()
        result = root / "result.json"
        if result.exists():
            payload = json.loads(result.read_text(encoding="utf-8"))
            candidate = payload.get("candidate")
            if candidate and candidate.get("candidate"):
                from workbench import Workbench
                candidate = Workbench(self.service).decorate_candidate(candidate)
                self.service.db.save_schedule_candidate(candidate)
            return {"running": False, **payload, **({"candidate": candidate} if candidate else {})}
        progress = root / "progress.json"
        candidate = None
        if progress.exists():
            payload = json.loads(progress.read_text(encoding="utf-8"))
            from workbench import Workbench
            candidate = Workbench(self.service).decorate_candidate(payload)
            self.service.db.save_schedule_candidate(candidate)
        if not running:
            return {"running": False, "candidate": candidate, "error": "排课进程提前退出，可重试"}
        return {"running": True, "candidate": candidate}

    def cancel(self):
        if self.process:
            if self.process.is_alive():
                self.process.terminate()
            self.process.join(timeout=5)
            self.process = None
        if self.folder:
            self.folder.cleanup()
            self.folder = None
        return {"cancelled": True}
