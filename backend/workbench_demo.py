"""Opt-in school fixture for testing the complete workbench flow."""
from __future__ import annotations


GRADES = ("四年级", "五年级", "六年级", "七年级", "八年级", "九年级")
VENUES = {
    "体育": (
        "体育馆 A 馆", "体育馆 B 馆", "田径场东区", "田径场西区",
        "风雨操场", "室外篮球场", "排球场", "体能训练场",
    ),
    "音乐": ("音乐教室 A", "音乐教室 B"),
    "美术": ("美术教室 A", "美术教室 B"),
    "信息技术": ("计算机房 A", "计算机房 B"),
    "实验探究": ("实验室 A", "实验室 B"),
    "劳动": ("劳动实践室", "创客教室"),
}


def demo_editor():
    courses = []
    for grade_index, grade in enumerate(GRADES):
        weekly = {
            "语文": 5, "数学": 5, "英语": 4, "体育": 3, "道德与法治": 2,
            "音乐": 1, "美术": 1, "信息技术": 1, "劳动": 1, "综合实践": 2,
            **({"科学": 3} if grade_index < 3 else {"物理": 2, "历史": 2, "地理": 2, "实验探究": 1}),
        }
        for group in range(10):
            for subject_index, (subject, hours) in enumerate(weekly.items()):
                # Core teachers cover two classes. Other teachers share up to five.
                team_size = 2 if hours >= 4 else 4 if hours >= 3 else 5
                teacher_index = group // team_size
                name = f"{grade[0]}{subject}教师 {teacher_index + 1:02d}"
                unavailable = "周三:1;周五:4" if teacher_index == 0 and subject_index % 4 == 0 else ""
                courses.append([grade, f"{grade}（{group + 1:02d}）班", subject, hours, name, "", unavailable])
    return {
        "fileName": "大规模演示数据",
        "demoResources": True,
        "tables": {
            "term": [["学校名称", "课序演示学校"], ["课表抬头名称", "全校课程表"], ["学期", "2026年秋季学期"]],
            "grades": [[grade, 4, 2 if i < 3 else 3] for i, grade in enumerate(GRADES)],
            "daily": [["每节课分钟", 40], ["上午第一节正式开始", "08:10"], ["下午第一节正式开始", "13:35"]],
            "events": [
                ["上午第1节前", 10, "预备"], ["上午第2节前", 15, "眼保健操"], ["上午第3节前", 30, "大课间"],
                ["上午第4节前", 15, "课间休息"], ["下午第1节前", 10, "预备"],
                ["下午第2节前", 15, "眼保健操"], ["下午第3节前", 15, "课间休息"],
            ],
            "courses": courses,
        },
    }


def add_demo_resources(parsed):
    rooms = {}
    venues = {}
    parsed["resources"] = []
    resources = parsed["resources"]
    for index, item in enumerate(parsed["classes"], 1):
        code = f"ROOM{index:03d}"
        # Unique even when classes from different grades use the same class label.
        name = f"{index:02d} · {item['班级名称']}教室"
        rooms[item["班级代码"]] = (index - 1, code)
        item["默认教室"] = name
        resources.append({"资源代码": code, "名称": name, "类型": "教室", "容量": 48})
    for subject, names in VENUES.items():
        codes = []
        for name in names:
            code = f"VENUE{len(resources) + 1:03d}"
            resources.append({
                "资源代码": code, "名称": name, "类型": "场地", "容量": 55,
                "不可用时段": "周三:1" if not codes else "",
            })
            codes.append(code)
        venues[subject] = codes
    for assignment in parsed["assignments"]:
        index, room = rooms[assignment["班级代码"]]
        shared = venues.get(assignment["科目"])
        assignment["资源代码"] = shared[index % len(shared)] if shared else room
