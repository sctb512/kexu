from __future__ import annotations

import time
import uuid
import json
from collections import defaultdict
from typing import Any

try:
    from ortools.sat.python import cp_model
except ImportError:  # pragma: no cover - surfaced as a clear runtime message
    cp_model = None


WEIGHTS = {"low": 1, "medium": 4, "high": 10}


def solve_schedule(db, time_limit_seconds: int = 50, *, frozen=None, on_solution=None, feasibility_only=False) -> dict[str, Any]:
    if cp_model is None:
        raise RuntimeError("未安装 OR-Tools，请先运行 npm run backend:install")
    started = time.monotonic()
    try:
        db.validate_bell_schedule_periods(db.bell_schedule(), db.max_morning_periods(), db.max_afternoon_periods())
    except ValueError as error:
        return {"status": "infeasible", "entries": [], "quality": db.quality([]), "messages": [str(error)], "elapsedMs": 0}
    assignments = [dict(row) for row in db.conn.execute("SELECT * FROM assignments ORDER BY class_id, subject")]
    if not assignments:
        return {
            "status": "infeasible",
            "entries": [],
            "quality": db.quality([]),
            "messages": ["没有可排的任课数据，请先导入任课安排"],
            "elapsedMs": 0,
        }

    class_grade = {row["id"]: row["grade"] for row in db.conn.execute("SELECT id, grade FROM classes")}
    grade_periods = {item["grade"]: item for item in db.grade_periods()}
    available_by_grade = {grade: db.available_periods_for_grade(grade) for grade in grade_periods}
    unpopular_by_grade = {grade: db.unpopular_periods_for_grade(grade) for grade in grade_periods}
    max_periods = db.max_periods()
    max_morning = db.max_morning_periods()
    core_subjects = set(json.loads(db.get_setting("core_subjects", '["语文", "数学", "英语"]')))
    teachers_unavailable = {
        row["id"]: {(int(item["day"]), int(item["period"])) for item in __import__("json").loads(row["unavailable"])}
        for row in db.conn.execute("SELECT id, unavailable FROM teachers")
    }
    resources_unavailable = {
        row["id"]: {(int(item["day"]), int(item["period"])) for item in __import__("json").loads(row["unavailable"])}
        for row in db.conn.execute("SELECT id, unavailable FROM resources")
    }
    classes_unavailable = {
        row["id"]: {(int(item["day"]), int(item["period"])) for item in json.loads(row["unavailable"])}
        for row in db.conn.execute("SELECT id, unavailable FROM classes")
    }
    rules = {rule["id"]: rule for rule in db.rules()}
    model = cp_model.CpModel()
    slots_by_assignment: dict[str, list[tuple[int, int]]] = {}
    variables: dict[tuple[str, int, int], Any] = {}
    current_hint_slots: dict[tuple[str, str, str, str | None], set[tuple[int, int]]] = defaultdict(set)
    for entry in db.entries():
        signature = (entry["classId"], entry["subject"], entry["teacherId"], entry.get("resourceId"))
        current_hint_slots[signature].add((entry["day"], entry["period"]))

    for assignment in assignments:
        grade = class_grade[assignment["class_id"]]
        periods = available_by_grade.get(grade, list(range(1, 8)))
        slots = [(day, period) for day in range(5) for period in periods]
        slots_by_assignment[assignment["id"]] = slots
        for day, period in slots:
            var = model.new_bool_var(f"x_{assignment['id']}_{day}_{period}")
            variables[(assignment["id"], day, period)] = var
            if (day, period) in teachers_unavailable.get(assignment["teacher_id"], set()):
                model.add(var == 0)
            if (day, period) in classes_unavailable.get(assignment["class_id"], set()):
                model.add(var == 0)
            if assignment["resource_id"] and (day, period) in resources_unavailable.get(assignment["resource_id"], set()):
                model.add(var == 0)
            if current_hint_slots:
                signature = (
                    assignment["class_id"],
                    assignment["subject"],
                    assignment["teacher_id"],
                    assignment["resource_id"],
                )
                model.add_hint(var, int((day, period) in current_hint_slots.get(signature, set())))
        model.add(sum(variables[(assignment["id"], day, period)] for day, period in slots) == assignment["weekly_hours"])
        if frozen and assignment["id"] in frozen:
            fixed = {tuple(slot) for slot in frozen[assignment["id"]]}
            for day, period in slots:
                model.add(variables[(assignment["id"], day, period)] == int((day, period) in fixed))

    for day in range(5):
        for period in range(1, max_periods + 1):
            by_class: defaultdict[str, list[Any]] = defaultdict(list)
            by_teacher: defaultdict[str, list[Any]] = defaultdict(list)
            by_resource: defaultdict[str, list[Any]] = defaultdict(list)
            for assignment in assignments:
                key = (assignment["id"], day, period)
                if key not in variables:
                    continue
                var = variables[key]
                by_class[assignment["class_id"]].append(var)
                by_teacher[assignment["teacher_id"]].append(var)
                if assignment["resource_id"]:
                    by_resource[assignment["resource_id"]].append(var)
            for groups in (by_class, by_teacher, by_resource):
                for group in groups.values():
                    model.add(sum(group) <= 1)

    for teacher_id in {a["teacher_id"] for a in assignments}:
        for day in range(5):
            day_vars = [
                variables[(a["id"], day, period)]
                for a in assignments
                if a["teacher_id"] == teacher_id
                for period in range(1, max_periods + 1)
                if (a["id"], day, period) in variables
            ]
            model.add(sum(day_vars) <= 3)

    penalties: list[Any] = []
    for assignment in assignments:
        grade = class_grade[assignment["class_id"]]
        config = grade_periods.get(grade, {"morning": 4, "total": 7})
        morning_periods = config["morning"]
        last_period = max(available_by_grade.get(grade, list(range(1, 8))))
        unpopular_periods = unpopular_by_grade.get(grade, {4, 7})
        for day, period in slots_by_assignment[assignment["id"]]:
            var = variables[(assignment["id"], day, period)]
            if rules.get("core_morning", {}).get("enabled") and assignment["subject"] in core_subjects and period > morning_periods:
                penalties.append(var * WEIGHTS[rules["core_morning"]["weight"]])
            if rules.get("non_core_afternoon", {}).get("enabled") and assignment["subject"] not in core_subjects and period <= morning_periods:
                penalties.append(var * WEIGHTS[rules["non_core_afternoon"]["weight"]])
            if rules.get("core_early", {}).get("enabled") and assignment["subject"] in core_subjects and period > min(3, morning_periods):
                penalties.append(var * WEIGHTS[rules["core_early"]["weight"]])
            if rules.get("avoid_core_last", {}).get("enabled") and assignment["subject"] in core_subjects and period == last_period:
                penalties.append(var * WEIGHTS[rules["avoid_core_last"]["weight"]])
            if rules.get("unpopular_balance", {}).get("enabled") and period in unpopular_periods:
                penalties.append(var * WEIGHTS[rules["unpopular_balance"]["weight"]])

    teacher_hours: defaultdict[str, int] = defaultdict(int)
    for assignment in assignments:
        teacher_hours[assignment["teacher_id"]] += assignment["weekly_hours"]

    if rules.get("core_double_periods", {}).get("enabled"):
        weight = WEIGHTS[rules["core_double_periods"]["weight"]]
        for assignment in assignments:
            if assignment["subject"] not in core_subjects:
                continue
            target_days = min(2, assignment["weekly_hours"] // 2)
            if target_days <= 0:
                continue
            grade = class_grade[assignment["class_id"]]
            morning_count = grade_periods.get(grade, {"morning": 4})["morning"]
            available_periods = sorted(available_by_grade.get(grade, list(range(1, 8))))
            consecutive_pairs = [
                (first, second)
                for first, second in zip(available_periods, available_periods[1:])
                if second == first + 1 and ((first <= morning_count and second <= morning_count) or (first > max_morning and second > max_morning))
            ]
            double_days = []
            for day in range(5):
                pair_vars = []
                for first, second in consecutive_pairs:
                    first_var = variables.get((assignment["id"], day, first))
                    second_var = variables.get((assignment["id"], day, second))
                    if first_var is None or second_var is None:
                        continue
                    pair = model.new_bool_var(f"double_pair_{assignment['id']}_{day}_{first}")
                    model.add(pair <= first_var)
                    model.add(pair <= second_var)
                    model.add(pair >= first_var + second_var - 1)
                    pair_vars.append(pair)
                double_day = model.new_bool_var(f"double_day_{assignment['id']}_{day}")
                if pair_vars:
                    model.add(sum(pair_vars) >= 1).only_enforce_if(double_day)
                    model.add(sum(pair_vars) == 0).only_enforce_if(double_day.Not())
                else:
                    model.add(double_day == 0)
                double_days.append(double_day)
            deficit = model.new_int_var(0, target_days, f"double_deficit_{assignment['id']}")
            excess = model.new_int_var(0, 5, f"double_excess_{assignment['id']}")
            model.add(deficit >= target_days - sum(double_days))
            model.add(excess >= sum(double_days) - target_days)
            penalties.append(deficit * weight * 6)
            penalties.append(excess * weight)

    if rules.get("unpopular_balance", {}).get("enabled"):
        weight = WEIGHTS[rules["unpopular_balance"]["weight"]]
        for teacher_id, hours in teacher_hours.items():
            bad_vars = []
            for assignment in assignments:
                if assignment["teacher_id"] != teacher_id:
                    continue
                grade = class_grade[assignment["class_id"]]
                for day in range(5):
                    for period in unpopular_by_grade.get(grade, {4, 7}):
                        if (assignment["id"], day, period) in variables:
                            bad_vars.append(variables[(assignment["id"], day, period)])
            bad_count = model.new_int_var(0, hours, f"bad_count_{teacher_id}")
            model.add(bad_count == sum(bad_vars))
            expected = round(sum(
                assignment["weekly_hours"]
                * len(unpopular_by_grade.get(class_grade[assignment["class_id"]], {4, 7}))
                / len(available_by_grade.get(class_grade[assignment["class_id"]], list(range(1, 8))))
                for assignment in assignments
                if assignment["teacher_id"] == teacher_id
            ))
            deviation = model.new_int_var(0, hours, f"bad_deviation_{teacher_id}")
            model.add_abs_equality(deviation, bad_count - expected)
            penalties.append(deviation * weight)

    if rules.get("daily_balance", {}).get("enabled"):
        weight = WEIGHTS[rules["daily_balance"]["weight"]]
        for teacher_id, hours in teacher_hours.items():
            for day in range(5):
                day_vars = [
                    variables[(assignment["id"], day, period)]
                    for assignment in assignments
                    if assignment["teacher_id"] == teacher_id
                    for period in range(1, max_periods + 1)
                    if (assignment["id"], day, period) in variables
                ]
                day_count = model.new_int_var(0, 3, f"day_count_{teacher_id}_{day}")
                model.add(day_count == sum(day_vars))
                deviation = model.new_int_var(0, 15, f"day_deviation_{teacher_id}_{day}")
                model.add_abs_equality(deviation, day_count * 5 - hours)
                penalties.append(deviation * weight)
    if rules.get("avoid_three_consecutive", {}).get("enabled"):
        weight = WEIGHTS[rules["avoid_three_consecutive"]["weight"]]
        for teacher_id in teacher_hours:
            for day in range(5):
                for first_period in range(1, max(1, max_periods - 1)):
                    if first_period <= max_morning < first_period + 2:
                        continue
                    window = [
                        variables[(assignment["id"], day, period)]
                        for assignment in assignments
                        if assignment["teacher_id"] == teacher_id
                        for period in range(first_period, first_period + 3)
                        if (assignment["id"], day, period) in variables
                    ]
                    if not window:
                        continue
                    consecutive = model.new_bool_var(f"consecutive_{teacher_id}_{day}_{first_period}")
                    model.add(sum(window) == 3).only_enforce_if(consecutive)
                    model.add(sum(window) <= 2).only_enforce_if(consecutive.Not())
                    penalties.append(consecutive * weight * 3)

    if rules.get("unpopular_day_spread", {}).get("enabled"):
        weight = WEIGHTS[rules["unpopular_day_spread"]["weight"]]
        for teacher_id in teacher_hours:
            for day in range(5):
                bad_vars = []
                for assignment in assignments:
                    if assignment["teacher_id"] != teacher_id:
                        continue
                    grade = class_grade[assignment["class_id"]]
                    for period in unpopular_by_grade.get(grade, {4, 7}):
                        if (assignment["id"], day, period) in variables:
                            bad_vars.append(variables[(assignment["id"], day, period)])
                excess = model.new_int_var(0, 2, f"unpopular_day_{teacher_id}_{day}")
                model.add(excess >= sum(bad_vars) - 1)
                penalties.append(excess * weight)

    if rules.get("avoid_first_last", {}).get("enabled"):
        weight = WEIGHTS[rules["avoid_first_last"]["weight"]]
        for teacher_id in teacher_hours:
            for day in range(5):
                first_vars = []
                last_vars = []
                for assignment in assignments:
                    if assignment["teacher_id"] != teacher_id:
                        continue
                    grade = class_grade[assignment["class_id"]]
                    last_period = max(available_by_grade.get(grade, list(range(1, 8))))
                    if (assignment["id"], day, 1) in variables:
                        first_vars.append(variables[(assignment["id"], day, 1)])
                    if (assignment["id"], day, last_period) in variables:
                        last_vars.append(variables[(assignment["id"], day, last_period)])
                first_present = model.new_bool_var(f"first_present_{teacher_id}_{day}")
                last_present = model.new_bool_var(f"last_present_{teacher_id}_{day}")
                model.add(sum(first_vars) >= 1).only_enforce_if(first_present)
                model.add(sum(first_vars) == 0).only_enforce_if(first_present.Not())
                model.add(sum(last_vars) >= 1).only_enforce_if(last_present)
                model.add(sum(last_vars) == 0).only_enforce_if(last_present.Not())
                both = model.new_bool_var(f"first_last_{teacher_id}_{day}")
                model.add(both <= first_present)
                model.add(both <= last_present)
                model.add(both >= first_present + last_present - 1)
                penalties.append(both * weight)

    if rules.get("teacher_gaps", {}).get("enabled"):
        weight = WEIGHTS[rules["teacher_gaps"]["weight"]]
        for teacher_id in teacher_hours:
            for day in range(5):
                for first_period in range(1, max(1, max_periods - 1)):
                    if first_period <= max_morning < first_period + 2:
                        continue
                    period_expr = []
                    for period in (first_period, first_period + 1, first_period + 2):
                        period_expr.append(sum(
                            variables[(assignment["id"], day, period)]
                            for assignment in assignments
                            if assignment["teacher_id"] == teacher_id and (assignment["id"], day, period) in variables
                        ))
                    gap = model.new_bool_var(f"gap_{teacher_id}_{day}_{first_period}")
                    model.add(period_expr[0] + period_expr[2] - period_expr[1] >= 2).only_enforce_if(gap)
                    model.add(period_expr[0] + period_expr[2] - period_expr[1] <= 1).only_enforce_if(gap.Not())
                    penalties.append(gap * weight)

    if rules.get("subject_spread", {}).get("enabled"):
        for assignment in assignments:
            for day in range(5):
                day_vars = [
                    variables[(assignment["id"], day, period)]
                    for period in range(1, max_periods + 1)
                    if (assignment["id"], day, period) in variables
                ]
                allowed_same_day = 2 if (
                    assignment["subject"] in core_subjects
                    and rules.get("core_double_periods", {}).get("enabled")
                ) else 1
                excess = model.new_int_var(0, 6, f"same_day_{assignment['id']}_{day}")
                model.add(excess >= sum(day_vars) - allowed_same_day)
                penalties.append(excess * WEIGHTS[rules["subject_spread"]["weight"]])

    if rules.get("subject_period_variety", {}).get("enabled"):
        weight = WEIGHTS[rules["subject_period_variety"]["weight"]]
        for assignment in assignments:
            max_period = max(period for _, period in slots_by_assignment[assignment["id"]])
            for period in range(1, max_period + 1):
                period_vars = [
                    variables[(assignment["id"], day, period)]
                    for day in range(5)
                    if (assignment["id"], day, period) in variables
                ]
                excess = model.new_int_var(0, 4, f"same_period_{assignment['id']}_{period}")
                model.add(excess >= sum(period_vars) - 1)
                penalties.append(excess * weight)

    if penalties and not feasibility_only:
        model.minimize(sum(penalties))

    teacher_names = {row["id"]: row["name"] for row in db.conn.execute("SELECT id, name FROM teachers")}
    class_rows = {row["id"]: dict(row) for row in db.conn.execute("SELECT * FROM classes")}
    resource_names = {row["id"]: row["name"] for row in db.conn.execute("SELECT id, name FROM resources")}

    def extract(value):
        entries = []
        for assignment in assignments:
            for day, period in slots_by_assignment[assignment["id"]]:
                if value(variables[(assignment["id"], day, period)]) != 1:
                    continue
                school_class = class_rows[assignment["class_id"]]
                entries.append({
                    "id": f"lesson-{uuid.uuid4().hex[:12]}", "day": day, "period": period,
                    "subject": assignment["subject"], "teacherId": assignment["teacher_id"],
                    "teacherName": teacher_names[assignment["teacher_id"]], "classId": assignment["class_id"],
                    "className": school_class["name"], "grade": school_class["grade"],
                    "resourceId": assignment["resource_id"], "resourceName": resource_names.get(assignment["resource_id"]),
                })
        return entries

    class Progress(cp_model.CpSolverSolutionCallback):
        def __init__(self):
            super().__init__()
            self.last = 0.0

        def on_solution_callback(self):
            now = time.monotonic()
            if on_solution and (self.last == 0 or now - self.last > 1):
                self.last = now
                on_solution({"status": "feasible", "entries": extract(self.value),
                             "elapsedMs": round((now - started) * 1000)})
            if feasibility_only:
                self.stop_search()

    solver = cp_model.CpSolver()
    solver.parameters.max_time_in_seconds = float(time_limit_seconds)
    solver.parameters.num_search_workers = 8
    solver.parameters.random_seed = 20260826
    status = solver.solve(model, Progress())
    elapsed_ms = round((time.monotonic() - started) * 1000)
    if status not in (cp_model.OPTIMAL, cp_model.FEASIBLE):
        is_infeasible = status == cp_model.INFEASIBLE
        return {
            "status": "infeasible" if is_infeasible else "timeout",
            "entries": [],
            "quality": db.quality([]),
            "messages": _diagnose(db, assignments) if is_infeasible else [
                f"在 {time_limit_seconds} 秒时限内尚未找到合法方案，这不代表数据一定无解。建议先减少高权重软规则，或使用深度优化继续求解。"
            ],
            "elapsedMs": elapsed_ms,
        }

    entries = extract(solver.value)
    quality = db.quality(entries)
    return {
        "status": "optimal" if status == cp_model.OPTIMAL else "feasible",
        "entries": entries,
        "quality": quality,
        "messages": [f"已满足全部硬规则，软规则综合满足度 {quality['softScore']}%"],
        "elapsedMs": elapsed_ms,
    }


def _diagnose(db, assignments: list[dict[str, Any]]) -> list[str]:
    """Return concrete capacity conflicts before falling back to a relation-level hint."""
    teacher_rows = {row["id"]: dict(row) for row in db.conn.execute("SELECT * FROM teachers")}
    class_rows = {row["id"]: dict(row) for row in db.conn.execute("SELECT * FROM classes")}
    resource_rows = {row["id"]: dict(row) for row in db.conn.execute("SELECT * FROM resources")}
    teacher_unavailable = {
        teacher_id: {(int(item["day"]), int(item["period"])) for item in json.loads(row["unavailable"])}
        for teacher_id, row in teacher_rows.items()
    }
    class_unavailable = {
        class_id: {(int(item["day"]), int(item["period"])) for item in json.loads(row["unavailable"])}
        for class_id, row in class_rows.items()
    }
    resource_unavailable = {
        resource_id: {(int(item["day"]), int(item["period"])) for item in json.loads(row["unavailable"])}
        for resource_id, row in resource_rows.items()
    }
    by_teacher: defaultdict[str, list[dict[str, Any]]] = defaultdict(list)
    by_class: defaultdict[str, list[dict[str, Any]]] = defaultdict(list)
    by_resource: defaultdict[str, list[dict[str, Any]]] = defaultdict(list)
    for assignment in assignments:
        by_teacher[assignment["teacher_id"]].append(assignment)
        by_class[assignment["class_id"]].append(assignment)
        if assignment.get("resource_id"):
            by_resource[assignment["resource_id"]].append(assignment)

    messages: list[str] = []
    for teacher_id, items in by_teacher.items():
        hours = sum(int(item["weekly_hours"]) for item in items)
        periods = set()
        for item in items:
            grade = class_rows[item["class_id"]]["grade"]
            periods.update(db.available_periods_for_grade(grade))
        capacity = sum(
            min(3, sum((day, period) not in teacher_unavailable.get(teacher_id, set()) for period in periods))
            for day in range(5)
        )
        if hours > capacity:
            name = teacher_rows.get(teacher_id, {}).get("name", teacher_id)
            messages.append(
                f"教师“{name}”需要 {hours} 节，但在每日最多 3 节及其禁排时段下最多只能安排 {capacity} 节；请减少任课或释放禁排时段。"
            )

    for class_id, items in by_class.items():
        row = class_rows[class_id]
        periods = db.available_periods_for_grade(row["grade"])
        hours = sum(int(item["weekly_hours"]) for item in items)
        capacity = sum(
            (day, period) not in class_unavailable.get(class_id, set())
            for day in range(5)
            for period in periods
        )
        if hours > capacity:
            messages.append(
                f"班级“{row['name']}”需要 {hours} 节，但当前逐年级作息和班级禁排只提供 {capacity} 个课位；请增加课节或减少周课时。"
            )

    for resource_id, items in by_resource.items():
        hours = sum(int(item["weekly_hours"]) for item in items)
        possible_slots = {
            (day, period)
            for item in items
            for day in range(5)
            for period in db.available_periods_for_grade(class_rows[item["class_id"]]["grade"])
            if (day, period) not in resource_unavailable.get(resource_id, set())
        }
        if hours > len(possible_slots):
            name = resource_rows.get(resource_id, {}).get("name", resource_id)
            messages.append(
                f"场地“{name}”共被要求使用 {hours} 节，但可用时段只有 {len(possible_slots)} 个；请减少场地绑定或释放不可用时段。"
            )

    for assignment in assignments:
        class_row = class_rows[assignment["class_id"]]
        possible = [
            (day, period)
            for day in range(5)
            for period in db.available_periods_for_grade(class_row["grade"])
            if (day, period) not in teacher_unavailable.get(assignment["teacher_id"], set())
            and (day, period) not in class_unavailable.get(assignment["class_id"], set())
            and (
                not assignment.get("resource_id")
                or (day, period) not in resource_unavailable.get(assignment["resource_id"], set())
            )
        ]
        if int(assignment["weekly_hours"]) > len(possible):
            teacher_name = teacher_rows[assignment["teacher_id"]]["name"]
            messages.append(
                f"{class_row['name']}·{assignment['subject']}需要 {assignment['weekly_hours']} 节，但教师“{teacher_name}”与班级/场地共同可用时段只有 {len(possible)} 个。"
            )

    if messages:
        return messages[:8]
    return [
        "单项容量检查均可行，但多个班级共享教师或场地后仍无法同时满足。建议优先查看跨班教师、专用场地和集中禁排时段，并逐项放宽后重试。"
    ]
