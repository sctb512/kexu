"""The three-step workbench uses the same Excel parser and scheduler as the desktop app."""
from __future__ import annotations

import hashlib
import json
import os
import tempfile
from collections import Counter, defaultdict
from datetime import datetime
from io import BytesIO
from pathlib import Path

from openpyxl import load_workbook

from database import Database
from excel_service import ASSIGNMENT_RESOURCE, RESOURCE_COLUMNS, RESOURCE_SHEET, ExcelService, resolve_event_slot
from scheduler import solve_schedule


SECTIONS = {
    "term": ("学校与学期", ["字段", "填写内容"]),
    "grades": ("各年级每天课节数", ["年级", "上午节数", "下午节数"]),
    "daily": ("每日作息基础", ["字段", "填写内容"]),
    "events": ("课前与课间安排（可多行）", ["添加在", "时长（分钟）", "名称/备注"]),
}
COURSES = ["年级", "班级名称", "科目", "每周课时", "教师姓名", "同名教师标识（选填）", "教师不可排时段（选填）", ASSIGNMENT_RESOURCE]


DISPLAY_FIELDS = ("teacher", "className", "classroom", "venue", "bellNotes")


def digest(path: Path) -> str:
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def lesson_positions(entries):
    return Counter((e.get("grade"), e.get("className") or e["classId"], e["subject"], e.get("teacherName") or e["teacherId"], e.get("resourceName") or None, e["day"], e["period"]) for e in entries)


class Workbench:
    def __init__(self, service):
        self.service = service
        self.db = service.db
        self.excel = service.excel

    def read(self, key, default=None):
        return json.loads(self.db.get_setting(f"workbench_{key}", json.dumps(default)))

    def write(self, key, value):
        with self.db.conn:
            self.db.set_setting(f"workbench_{key}", json.dumps(value, ensure_ascii=False))

    def state(self, data=None):
        if data is None:
            data = self.db.bootstrap()
        operations = self.db.conn.execute(
            "SELECT undone FROM operations WHERE undoable=1 AND rowid > "
            "(SELECT COALESCE(MAX(rowid), 0) FROM operations WHERE action='自动排课')"
        ).fetchall()
        return {
            "data": data, "editor": self.read("editor"), "previous": self.read("schedule") if not data["entries"] else None,
            "binding": self.status(data), "display": self.display_preferences(), "canUndo": any(not op[0] for op in operations),
            "canRedo": any(op[0] for op in operations),
        }

    def draft(self, path, source_cells=None):
        workbook = load_workbook(BytesIO(Path(path).read_bytes()), read_only=True, data_only=False)
        try:
            editor = {"fileName": Path(path).name, "tables": {}}
            tables = editor["tables"]
            if "学期设置" in workbook.sheetnames:
                sheet = workbook["学期设置"]
                markers = [self.excel._find_value_row(sheet, title) for title, _ in SECTIONS.values()]
                for index, (key, (_, headers)) in enumerate(SECTIONS.items()):
                    marker = markers[index]
                    if marker:
                        end = next((row for row in markers[index + 1:] if row), None)
                        tables[key] = [
                            [(item.get(header) if item.get(header) is not None else "") for header in headers]
                            for _, item in self.excel._table_rows(sheet, marker + 1, end)
                        ]
            if "课程与任课" in workbook.sheetnames:
                sheet = workbook["课程与任课"]
                header = self.excel._find_header_row(sheet, COURSES[:5])
                if header:
                    course_rows = self.excel._table_rows(sheet, header, None)
                    tables["courses"] = [
                        [item.get(column) if item.get(column) is not None else "" for column in COURSES]
                        for _, item in course_rows
                    ]
                    if source_cells is not None:
                        from openpyxl.utils import get_column_letter
                        headers = {str(cell.value or "").strip(): get_column_letter(index)
                                   for index, cell in enumerate(sheet[header], 1)}
                        for index, (row, _) in enumerate(course_rows):
                            source_cells[index] = {column: f"{headers[column]}{row}" for column in headers}
            if RESOURCE_SHEET in workbook.sheetnames:
                sheet = workbook[RESOURCE_SHEET]
                header = self.excel._find_header_row(sheet, RESOURCE_COLUMNS[:2])
                tables["resources"] = [
                    [item.get(column) if item.get(column) is not None else "" for column in RESOURCE_COLUMNS]
                    for _, item in self.excel._table_rows(sheet, header, None)
                ] if header else [["缺少“名称”和“类型”表头", "", ""]]
        finally:
            workbook.close()
        for rows in tables.values():
            for row in rows:
                for index, value in enumerate(row):
                    if not isinstance(value, (str, int, float)):
                        row[index] = str(value)
        for row in tables.get("daily", []):
            if row[0] in ("上午第一节正式开始", "下午第一节正式开始"):
                row[1] = self.excel._excel_time_text(row[1])
        counts = [0, 0]
        for grade, am, pm in tables.get("grades", []):
            if not str(grade).strip():
                continue
            for index, value in enumerate((am, pm)):
                try:
                    count = float(value)
                except (ValueError, TypeError):
                    continue
                if count.is_integer() and 0 <= count <= 8:
                    counts[index] = max(counts[index], int(count))
        if "events" in tables:
            events = []
            for position, duration, label in tables["events"]:
                slot, automatic = resolve_event_slot(position, *counts)
                if not automatic or (slot and (duration != "" or str(label).strip())):
                    events.append([slot, duration, label])
            tables["events"] = events
        return editor

    def open_import(self, path):
        cells = {}
        editor = self.draft(path, cells)
        original_validation = self.excel.validate_import(path) if not editor["tables"] else None
        for key, labels in (
            ("term", ["学校名称", "课表抬头名称", "学期"]),
            ("daily", ["每节课分钟", "上午第一节正式开始", "下午第一节正式开始"]),
        ):
            values = dict(editor["tables"].get(key, []))
            editor["tables"][key] = [[label, values.get(label, "")] for label in labels]
        validation = original_validation or self.save_data(editor)["validation"]
        for row in validation["rows"]:
            if row.get("editorTable") != "courses":
                continue
            columns = cells.get(row["editorIndex"], {})
            if "禁排时段" in row["message"]:
                row["sourceCell"] = columns.get(COURSES[6])
            elif "未匹配" in row["message"]:
                row["sourceCell"] = columns.get(COURSES[7])
        return {"editor": editor, "validation": validation}

    def save_data(self, editor, commit=False, expected=None, confirmed=False):
        tables = editor["tables"]
        from openpyxl import Workbook
        wb = Workbook()
        sheet = wb.active
        sheet.title = "学期设置"
        for key, (title, headers) in SECTIONS.items():
            sheet.append([title])
            sheet.append(headers)
            for row in tables.get(key, []):
                sheet.append(row)
        courses = wb.create_sheet("课程与任课")
        courses.append(COURSES)
        for row in tables.get("courses", []):
            courses.append(row)
        if "resources" in tables:
            rooms = wb.create_sheet(RESOURCE_SHEET)
            rooms.append(RESOURCE_COLUMNS)
            for row in tables["resources"]:
                rooms.append(row)
        field_rows = {}
        line = 1
        for key in SECTIONS:
            line += 2
            for i, _ in enumerate(tables.get(key, [])):
                field_rows[line] = [key, i]
                line += 1
        with tempfile.TemporaryDirectory(prefix="kexu-edit-") as folder:
            path = Path(folder) / "排课数据.xlsx"
            wb.save(path)
            wb.close()
            result = self.excel.validate_import(str(path))
        for row in result["rows"]:
            coords = None
            if row["row"] >= 2 and row["sheet"] in ("课程与任课", RESOURCE_SHEET):
                coords = ["courses" if row["sheet"] == "课程与任课" else "resources", row["row"] - 2]
            elif row["sheet"] == "学期设置":
                coords = field_rows.get(row["row"])
                if coords is None and row["row"] == next((line - 2 for line, pair in field_rows.items() if pair == ["daily", 0]), -1):
                    coords = ["daily", 1]
            if coords:
                row["editorTable"], row["editorIndex"] = coords
        self.check_capacity(result["rows"])
        result.setdefault("resourceCount", 0)
        response = {"validation": result, "state": None}
        if not commit or any(row["status"] == "error" for row in result["rows"]):
            return response
        if expected is not None and expected != result["rows"]:
            raise ValueError("请先校验本次修改")

        previous = self.read("editor")
        entries = self.db.entries()
        def planning_inputs(saved):
            inputs = {}
            for key, rows in saved["tables"].items():
                if key == "term":
                    continue
                normalized = []
                for row in rows:
                    values = [str(cell if cell is not None else "").strip() for cell in row]
                    if not any(values) or (key == "events" and not any(values[1:])):
                        continue
                    if key == "courses":
                        values += [""] * (len(COURSES) - len(values))
                    normalized.append(values)
                if normalized:
                    inputs[key] = normalized if key == "events" else sorted(normalized)
            return inputs

        same_inputs = previous and planning_inputs(previous) == planning_inputs(editor) and previous.get("demoResources") == editor.get("demoResources")
        same_identity = previous and dict(previous["tables"]["term"]).get("学期") == dict(tables["term"]).get("学期") and (
            dict(previous["tables"]["term"]).get("学校名称") == dict(tables["term"]).get("学校名称"))
        if entries and same_inputs and same_identity:
            with self.db.conn:
                self.db.set_setting("schedule_title", dict(tables["term"])["课表抬头名称"].strip())
                self.db.set_setting("workbench_editor", json.dumps(editor, ensure_ascii=False))
            response["state"] = self.state()
            return response
        warnings = sum(row["status"] == "warning" for row in result["rows"])
        if expected is None and not confirmed and (entries or warnings):
            response["confirmation"] = {"replan": bool(entries), "warnings": warnings}
            return response
        if entries:
            self.remember_schedule()
        if editor.get("demoResources") and not self.excel.pending_import["resources"]:
            from workbench_demo import add_demo_resources
            add_demo_resources(self.excel.pending_import)
        self.excel.commit_import(extra_settings={"workbench_editor": json.dumps(editor, ensure_ascii=False)})
        response["state"] = self.state()
        return response

    def load_demo(self):
        if self.read("editor") or self.db.classes():
            return self.state()
        from workbench_demo import demo_editor
        editor = demo_editor()
        checked = self.save_data(editor)["validation"]["rows"]
        errors = [row["message"] for row in checked if row["status"] == "error"]
        if errors:
            raise ValueError("演示数据校验失败：" + "；".join(dict.fromkeys(errors)))
        return self.save_data(editor, commit=True, expected=checked)["state"]

    def check_capacity(self, rows):
        parsed = self.excel.pending_import
        if not parsed:
            return
        periods = {row["年级"]: (row["上午节数"], row["下午节数"]) for row in parsed["periods"]}
        morning = max((am for am, _ in periods.values()), default=0)
        teacher_load, class_load = Counter(), Counter()
        teacher_periods = {}
        for assignment in parsed["assignments"]:
            teacher = assignment["教师代码"]
            am, pm = periods[assignment["年级"]]
            teacher_periods.setdefault(teacher, set()).update(range(1, am + 1))
            teacher_periods[teacher].update(range(morning + 1, morning + pm + 1))
            teacher_load[teacher] += assignment["每周课时"]
            class_load[assignment["班级代码"]] += assignment["每周课时"]
        for item in parsed["classes"]:
            capacity = 5 * sum(periods[item["年级"]])
            week = class_load[item["班级代码"]]
            if week > capacity:
                rows.append(self.excel._validation_row("error", "课程与任课", 0,
                    message=f'{item["班级名称"]}每周要排 {week} 节，当前作息只提供 {capacity} 节。'))
        for item in parsed["teachers"]:
            code = item["教师代码"]
            unavailable = {(s["day"], s["period"]) for s in item.get("_unavailableSlots", [])}
            capacity = sum(min(3, sum((day, p) not in unavailable for p in teacher_periods.get(code, ()))) for day in range(5))
            if teacher_load[code] > capacity:
                rows.append(self.excel._validation_row("error", "课程与任课", 0,
                    message=f'{item["姓名"]}每周要排 {teacher_load[code]} 节，按每日最多 3 节和禁排时段只能排 {capacity} 节。'))

    def frozen_courses(self):
        previous = self.read("schedule")
        if not previous or not previous.get("entries"):
            return {}
        old = defaultdict(list)
        for entry in previous["entries"]:
            key = (entry["grade"], entry["className"], entry["subject"], entry["teacherName"], entry.get("resourceName") or "")
            old[key].append((entry["day"], entry["period"]))
        def by_name(items, key):
            return {item["name"]: item.get(key, []) for item in items}
        old_teachers = by_name(previous.get("teachers", []), "unavailable")
        teachers = by_name(self.db.teachers(), "unavailable")
        old_resources = by_name(previous.get("resources", []), "unavailable")
        resources = by_name(self.db.resources(), "unavailable")
        old_periods = {item["grade"]: (item["morning"], item["afternoon"]) for item in previous["periodConfig"]["byGrade"]}
        periods = {item["grade"]: (item["morning"], item["afternoon"]) for item in self.db.grade_periods()}
        # Period IDs for the entire afternoon shift when the school-wide morning maximum changes.
        # Those IDs must never be frozen into a timetable using the new coordinate system.
        if max((am for am, _ in old_periods.values()), default=0) != self.db.max_morning_periods():
            return {}
        frozen = {}
        for assignment in self.db.assignments():
            key = (assignment["grade"], assignment["className"], assignment["subject"],
                   assignment["teacherName"], assignment.get("resourceName") or "")
            slots = old.get(key, [])
            resource = assignment.get("resourceName")
            if (len(slots) == assignment["weeklyHours"] and old_periods.get(assignment["grade"]) == periods.get(assignment["grade"])
                and old_teachers.get(assignment["teacherName"]) == teachers.get(assignment["teacherName"])
                and (not resource or old_resources.get(resource) == resources.get(resource))):
                frozen[assignment["id"]] = slots
        return frozen

    def generate(self, mode, rules, subjects, on_progress=None):
        self.db.validate_bell_schedule_periods(self.db.bell_schedule(), self.db.max_morning_periods(), self.db.max_afternoon_periods())
        self.db.clear_schedule_candidate()
        self.db.update_rules(rules, subjects)
        fingerprint = self.db.schedule_fingerprint()
        before = self.db.entries() or (self.read("schedule") or {}).get("entries", [])
        frozen = self.frozen_courses() if mode == "local" else None
        timeout = 170 if mode == "optimize" else 35
        first = solve_schedule(self.db, min(8, timeout), frozen=frozen, on_solution=on_progress, feasibility_only=True)
        if first["status"] in {"optimal", "feasible"}:
            # The first candidate is available immediately while the objective is improved.
            if on_progress:
                on_progress(first)
            result = solve_schedule(self.db, timeout - 8, frozen=frozen, on_solution=on_progress)
            if result["status"] not in {"optimal", "feasible"}:
                result = first
        else:
            result = first if first["status"] == "infeasible" else solve_schedule(
                self.db, timeout - 8, frozen=frozen, on_solution=on_progress)
        if self.db.schedule_fingerprint() != fingerprint:
            raise ValueError("排课期间数据已变化，请按最新数据重新生成")
        if result["status"] in {"feasible", "optimal"}:
            result = self.decorate_candidate(result, before)
            result["frozenLessons"] = sum(len(slots) for slots in (frozen or {}).values())
            self.db.save_schedule_candidate(result)
        else:
            if mode == "local":
                result["messages"].insert(0, "保留未变课程时未找到可行调整，可选择全校重新排课。")
            result["diagnostics"] = self.diagnostics(result["messages"])
        return result

    def decorate_candidate(self, result, before=None):
        result = dict(result)
        result["candidate"] = True
        result["quality"] = self.db.quality(result["entries"])
        result["beforeQuality"] = self.db.quality() if self.db.entries() else None
        previous = before if before is not None else self.db.entries() or (self.read("schedule") or {}).get("entries", [])
        differences = (lesson_positions(result["entries"]) - lesson_positions(previous),
                       lesson_positions(previous) - lesson_positions(result["entries"]))
        result["changedLessons"] = max(sum(change.values()) for change in differences) if previous else None
        changes = []
        if previous:
            def signature(entry):
                return (entry["grade"], entry["className"], entry["subject"], entry["teacherName"], entry.get("resourceName") or "")
            old_by_course = defaultdict(list)
            new_by_course = defaultdict(list)
            for entry in previous:
                old_by_course[signature(entry)].append((entry["day"], entry["period"]))
            for entry in result["entries"]:
                new_by_course[signature(entry)].append((entry["day"], entry["period"]))
            for key in sorted(set(old_by_course) | set(new_by_course)):
                old_slots = set(old_by_course[key])
                new_slots = set(new_by_course[key])
                if old_slots != new_slots:
                    changes.append({"className": key[1], "subject": key[2], "teacherName": key[3],
                                    "removed": sorted(old_slots - new_slots), "added": sorted(new_slots - old_slots)})
        result["changes"] = changes
        result["preferences"] = self.preferences(result["entries"], self.db.rules(), json.loads(self.db.get_setting("core_subjects")))
        return result

    def diagnostics(self, messages):
        data = self.db.bootstrap()
        result = []
        for message in messages:
            related = [item for item in data["assignments"] if item["teacherName"] in message or item["className"] in message or (item.get("resourceName") and item["resourceName"] in message)]
            query = related[0]["teacherName"] if related and related[0]["teacherName"] in message else related[0]["className"] if related else ""
            result.append({"message": message, "query": query, "page": "courses" if related else "settings"})
        return result

    def preferences(self, entries, rules, subjects):
        enabled = {rule["id"] for rule in rules if rule["enabled"]}
        core = set(subjects)
        morning = {item["grade"]: item["morning"] for item in self.db.grade_periods()}
        max_morning = max(morning.values(), default=0)
        by_course = defaultdict(list)
        non_core_total = non_core_afternoon = 0
        for entry in entries:
            if entry["subject"] in core:
                by_course[entry["classId"], entry["subject"]].append(entry)
            else:
                non_core_total += 1
                non_core_afternoon += int(entry["period"] > max_morning)
        result = []
        if "core_double_periods" in enabled:
            total = met = 0
            for course in by_course.values():
                target = min(2, len(course) // 2)
                if target == 0:
                    continue
                periods = {(entry["day"], entry["period"]) for entry in course}
                morning_count = morning[course[0]["grade"]]
                days = {day for day, p in periods if (day, p + 1) in periods and (p + 1 <= morning_count or p > max_morning)}
                total += 1
                met += int(len(days) >= target)
            if total:
                result.append({"label": "达到主科连堂目标的班级课程", "met": met, "total": total})
        if "non_core_afternoon" in enabled and non_core_total:
            result.append({"label": "其他科目排在下午", "met": non_core_afternoon, "total": non_core_total})
        return result

    def remember_schedule(self):
        data = self.db.bootstrap()
        if data["entries"]:
            data["pendingCandidate"] = None
            self.write("schedule", data)

    def mutate_schedule(self, action, **args):
        if action == "accept":
            data = self.service.accept_candidate()
        elif action == "swap":
            self.db.validate_bell_schedule_periods(self.db.bell_schedule(), self.db.max_morning_periods(), self.db.max_afternoon_periods())
            data = self.db.swap_commit(args["sourceId"], args.get("targetId"), args["targetDay"], args["targetPeriod"])
        elif action in {"undo", "redo"}:
            flag = "canUndo" if action == "undo" else "canRedo"
            state = self.state()
            if not state[flag] or not state["data"]["entries"]:
                return state
            data = getattr(self.db, action)()
        else:
            raise ValueError("未知的调课操作")
        return self.state(data)

    def targets(self, source_id, cells, explain=False):
        entries = self.db.entries()
        by_id = {entry["id"]: entry for entry in entries}
        source = by_id.get(source_id)
        if not source:
            raise ValueError("源课程不存在")
        slots = Counter()
        daily = Counter()
        classes = {item["id"]: item for item in self.db.classes()}
        teachers = {item["id"]: item for item in self.db.teachers()}
        resources = {item["id"]: item for item in self.db.resources()}
        periods = {item["grade"]: set(self.db.available_periods_for_grade(item["grade"])) for item in self.db.grade_periods()}
        unavailable = {
            item["id"]: {(slot["day"], slot["period"]) for slot in item.get("unavailable", [])}
            for item in [*classes.values(), *teachers.values(), *resources.values()]
        }

        def keys(entry, day, period):
            return [(entry[key], day, period) for key in ("classId", "teacherId", "resourceId") if entry.get(key)]

        def count(entry, day, period, amount):
            for key in keys(entry, day, period):
                slots[key] += amount
            daily[entry["teacherId"], day] += amount

        def conflicts(entry, day, period):
            result = []
            if period not in periods.get(entry["grade"], ()):
                result.append(f'{entry["className"]}的作息没有这一课节')
            labels = {
                "classId": entry["className"],
                "teacherId": entry["teacherName"],
                "resourceId": entry.get("resourceName"),
            }
            for field, label in labels.items():
                if not entry.get(field):
                    continue
                key = (entry[field], day, period)
                if slots[key]:
                    result.append(f"{label}在该时段已有课程")
                if (day, period) in unavailable.get(entry[field], ()):
                    result.append(f"{label}在该时段不可用")
            if daily[entry["teacherId"], day] >= 3:
                result.append(f'{entry["teacherName"]}当天已排满 3 节正课')
            return result

        for entry in entries:
            if entry["id"] != source_id:
                count(entry, entry["day"], entry["period"], 1)
        legal = []
        for cell in cells:
            day, period = cell["targetDay"], cell["targetPeriod"]
            target_id = cell.get("targetId")
            target = by_id.get(target_id)
            if day not in range(5) or (target_id and (not target or (target["day"], target["period"]) != (day, period))):
                reasons = ["目标课程已变化，请重新选择"]
            elif (day, period) == (source["day"], source["period"]):
                reasons = ["两节课处于同一时间，交换不会改变课表"]
            else:
                if target:
                    count(target, day, period, -1)
                reasons = conflicts(source, day, period)
                if target:
                    count(source, day, period, 1)
                    reasons.extend(conflicts(target, source["day"], source["period"]))
                    count(source, day, period, -1)
                    count(target, day, period, 1)
            if explain:
                legal.append({**cell, "reasons": list(dict.fromkeys(reasons))})
            elif not reasons:
                legal.append({"targetDay": day, "targetPeriod": period})
        return legal

    def display_preferences(self):
        preferences = self.read("display", {})
        return {**{field: preferences.get(field, True) for field in DISPLAY_FIELDS},
                "density": preferences.get("density", "compact")}

    def save_display(self, display):
        if set(display) - {"density"} != set(DISPLAY_FIELDS) or any(type(display[field]) is not bool for field in DISPLAY_FIELDS) or display.get("density", "compact") not in ("compact", "detailed"):
            raise ValueError("课表显示选项无效")
        self.write("display", display)
        return {"display": self.display_preferences(), "binding": self.status(self.db.bootstrap())}

    def template_signature(self, binding=None):
        binding = self.read("binding") if binding is None else binding
        selected = (binding or {}).get("templates", {})
        signature = []
        for kind, template_id in sorted(selected.items()):
            if not template_id:
                continue
            row = self.db.conn.execute("SELECT mapping_json, file_path, active FROM export_templates WHERE id=?", (template_id,)).fetchone()
            signature.append([kind, template_id, row["mapping_json"], digest(Path(row["file_path"])) if Path(row["file_path"]).exists() else "missing", row["active"]] if row else [kind, template_id, "deleted"])
        return signature

    def revision(self, data, display=None, binding=None):
        if not data["entries"]:
            return None
        source = [data[k] for k in ("termTitle", "schoolName", "scheduleTitle", "periodConfig", "entries")]
        source.append({field: (self.display_preferences() if display is None else display)[field] for field in DISPLAY_FIELDS})
        source.append(self.template_signature(binding))
        return hashlib.sha256(json.dumps(source, sort_keys=True, ensure_ascii=False).encode()).hexdigest()

    def status(self, data):
        binding = self.read("binding")
        if not binding:
            return {"status": "unbound"}
        revision = self.revision(data)
        status = "synced" if revision == binding["revision"] else "pending"
        if (data["schoolName"], data["termTitle"]) != tuple(binding["scope"]):
            status = "other-term"
        elif not revision:
            status = "awaiting-schedule"
        else:
            status = binding.get("issue") or status
        return {**binding, "status": status, "currentRevision": revision}

    def publish(self, path=None, templates=None, export_types=None, include_index=True):
        snapshot = Database(":memory:")
        try:
            self.db.conn.backup(snapshot.conn)
            return self._publish_snapshot(snapshot, path, templates, export_types, include_index)
        finally:
            snapshot.close()

    def _publish_snapshot(self, snapshot, path, templates, export_types, include_index):
        data = snapshot.bootstrap()
        display = json.loads(snapshot.get_setting("workbench_display", "{}"))
        display = {field: display.get(field, True) for field in DISPLAY_FIELDS}
        revision = self.revision(data, display)
        if not revision or data["quality"]["hardConflicts"] or data["quality"]["scheduled"] != data["quality"]["total"]:
            raise ValueError("请先采用一份课时完整且无硬冲突的课表")
        binding = self.read("binding")
        is_first_write = path is not None
        scope = [data["schoolName"], data["termTitle"]]
        if is_first_write:
            destination = Path(path)
            if destination.suffix.lower() != ".xlsx":
                raise ValueError("请选择 .xlsx 文件")
            expected = digest(destination) if destination.exists() else None
            next_binding = {"path": str(destination), "scope": scope, "templates": templates or {}, "revision": None, "exportTypes": export_types or ["all", "class", "teacher"], "includeIndex": include_index}
        elif binding and binding["scope"] == scope:
            destination = Path(binding["path"])
            expected = binding["fingerprint"]
            next_binding = dict(binding)
        else:
            return self.status(self.db.bootstrap())

        revision = self.revision(data, display, next_binding)
        def failure(status, message):
            if is_first_write:
                raise ValueError(message)
            next_binding.update(issue=status, message=message)
            self.write("binding", next_binding)
            return self.status(self.db.bootstrap())

        try:
            before = digest(destination) if destination.exists() else None
            if before != expected:
                return failure("conflict", "Excel 已被移动或在外部修改。原文件保持原样，请重新选择发布位置。")
            if not is_first_write and revision == binding["revision"]:
                next_binding.update(issue=None, message=None)
                self.write("binding", next_binding)
                return self.status(self.db.bootstrap())
            with tempfile.TemporaryDirectory(prefix=".kexu-publish-", dir=destination.parent) as staging:
                exporter = ExcelService(snapshot, str(self.excel.template_dir), display=display)
                rendered = exporter.export_all(staging, next_binding["templates"], "workbook", False,
                    export_types=next_binding.get("exportTypes"), include_index=next_binding.get("includeIndex", False))
                verified = digest(Path(rendered["paths"][0]))
                current = digest(destination) if destination.exists() else None
                if current != expected:
                    return failure("conflict", "写入期间 Excel 已被外部修改，请重新选择发布位置。")
                os.replace(rendered["paths"][0], destination)
        except PermissionError:
            return failure("locked", "Excel 暂时无法写入。请关闭 Excel 或 WPS 后重试。")
        except OSError as error:
            return failure("error", f"无法写入 Excel：{error}")
        except ValueError as error:
            if is_first_write:
                raise
            return failure("error", str(error))
        next_binding.update(revision=revision, fingerprint=verified, updatedAt=datetime.now().isoformat(timespec="seconds"),
                            issue=None, message=None, sheetCount=rendered["sheetCount"])
        self.write("binding", next_binding)
        self.db.add_operation("同步 Excel", f"已更新 {destination.name}（{rendered['sheetCount']} 张工作表）", False, {})
        return self.status(self.db.bootstrap())
