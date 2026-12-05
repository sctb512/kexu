"""Run the real GPUI window against an isolated school and verify Excel contents."""
from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
import tempfile
import time
import zipfile
from pathlib import Path

from openpyxl import Workbook, load_workbook
from openpyxl.styles import Font

PROJECT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(PROJECT / "backend"))
from service import KexuService


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--binary", type=Path, default=PROJECT / "native/target/debug/kexu-native")
    parser.add_argument("--output", type=Path)
    parser.add_argument("--large", action="store_true")
    parser.add_argument("--require-bundled", action="store_true", help="Disable the development Python fallback")
    args = parser.parse_args()
    output = args.output or Path(tempfile.mkdtemp(prefix="课序GPUI-验收-"))
    output=output.resolve()
    output.mkdir(parents=True, exist_ok=True)
    source = output / "真实导入-中文.xlsx"
    service = KexuService(str(output / "fixture.sqlite"), str(output / "fixture-templates"))
    service.excel.create_import_template(str(source), include_resources=True)
    service.db.close()
    workbook = load_workbook(source)
    sheet = workbook["课程与任课"]
    sheet["H5"] = "实验室 A"
    sheet["H6"] = "实验室 A"
    workbook.save(source)
    workbook.close()
    published = output / "全部课表.xlsx"
    report = {"platform": sys.platform, "output": str(output), "runs": []}

    def run(name, steps, data_name="资料"):
        script = output / f"{name}.json"
        result = output / f"{name}-result.json"
        result.unlink(missing_ok=True)
        script.write_text(json.dumps({"steps": steps, "output": str(result)}, ensure_ascii=False), encoding="utf-8")
        environment = {**os.environ, "KEXU_PROJECT": str(PROJECT), "KEXU_NATIVE_DATA": str(output / data_name)}
        if sys.platform == "win32":
            environment["KEXU_PYTHON"] = str(PROJECT / "backend/.venv/Scripts/python.exe")
        if args.require_bundled:
            environment["KEXU_PYTHON"] = str(output / "nonexistent-development-python")
        log_path = output / f"{name}.log"
        with log_path.open("w", encoding="utf-8") as log:
            process = subprocess.Popen([str(args.binary.resolve()), "--automation", str(script)], env=environment, stdout=log, stderr=log)
            started = time.monotonic()
            try:
                while time.monotonic() - started < 190 and not result.exists():
                    if process.poll() is not None:
                        code=process.returncode
                        diagnostic={'exitCode':code,'hex':hex(code & 0xffffffff),'log':str(log_path)}
                        (output / f'{name}-启动诊断.json').write_text(json.dumps(diagnostic,ensure_ascii=False,indent=2),encoding='utf-8')
                        raise AssertionError(f"原生窗口提前退出（{code}, {hex(code & 0xffffffff)}），请查看 {log_path}")
                    time.sleep(.2)
                if not result.exists():
                    raise AssertionError(f"原生端到端验证超时，请查看 {log_path}")
                payload = json.loads(result.read_text(encoding="utf-8"))
                if not payload["passed"]:
                    raise AssertionError(payload["notice"])
                process.wait(timeout=15)
                report["runs"].append({"name": name, "passed": True, "seconds": round(time.monotonic() - started, 2)})
                return payload
            finally:
                if process.poll() is None:
                    process.terminate()
                    process.wait(timeout=10)

    wait = lambda field: {"op": "wait", "field": field}
    expect = lambda field, value: {"op": "assert", "field": field, "equals": value}
    path = lambda kind, value: {"op": "path", "kind": kind, "path": str(value)}

    edit=lambda table,row,col,value:{"op":"edit","table":table,"row":row,"col":col,"value":value}
    run("手动录入与课节联动", [wait("loaded"),{"op":"manual"},expect("boundsReady",False),expect("orphanEvents",0),
        edit("grades",0,0,"任意年级"),expect("slotCount",7),
        edit("grades",0,1,""),expect("boundsReady",False),expect("orphanEvents",0),
        edit("grades",0,1," 3 "),edit("grades",0,2,2),expect("slotCount",5),expect("orphanEvents",0),
        edit("events",4,2,"学校自定活动"),edit("grades",0,2,1),expect("slotCount",4),expect("orphanEvents",1),
        edit("grades",0,2,2),expect("orphanEvents",0),
        edit("term",0,1,"手动录入学校"),edit("term",2,1,"测试学期"),
        edit("courses",0,0,"任意年级"),edit("courses",0,1,"甲班"),edit("courses",0,2,"阅读"),edit("courses",0,3,5),edit("courses",0,4,"甲老师"),
        {"op":"save"},wait("saved"),{"op":"solve","mode":"quick"},wait("candidate"),{"op":"adopt"},wait("schedule"),expect("scheduled",5),expect("hardConflicts",0),
        path("publish",output/"手动录入课表.xlsx"),wait("synced"),expect("sheetCount",4)],data_name="手动录入资料")

    payload = run("完整流程", [
        wait("loaded"), expect("scheduled", 0), expect("uiPage","data"), expect("solverOpen",False),
        path("template-download", output / "下载模板.xlsx"), wait("idle"),
        path("import", source), wait("idle"),
        {"op": "edit", "table": "courses", "row": 0, "col": 4, "value": "原生中文教师"},
        {"op": "save"}, wait("saved"), expect("uiPage","data"),
        {"op": "solve", "mode": "quick"}, wait("candidate"), expect("solverOpen",True), expect("candidateConflicts", 0),
        {"op": "adopt"}, wait("schedule"), expect("uiPage","schedule"), expect("solverOpen",False), expect("scheduled", 10), expect("hardConflicts", 0),
        path("publish", published), wait("synced"), expect("sheetCount", 6),
        {"op": "swap"}, wait("idle"), wait("synced"), expect("hardConflicts", 0),
        {"op": "undo"}, wait("idle"), wait("synced"),
        {"op": "redo"}, wait("idle"), wait("synced"),
        {"op": "display", "fields": {"teacher": False, "venue": False, "density": "detailed"}}, wait("idle"), wait("synced"),
        path("backup", output / "完整备份.paike-backup"), wait("idle"),
        {"op": "checkpoint", "name": "完成调课与发布"},
    ])
    workbook = load_workbook(published)
    assert len(workbook.sheetnames) == 6
    assert workbook.sheetnames[0] == "课表目录"
    class_sheets = [sheet for sheet in workbook if sheet.title.startswith("班级-")]
    assert len(class_sheets) == 2
    text = " ".join(str(value or "") for sheet in class_sheets for row in sheet.values for value in row)
    assert "08:10" in text and "原生中文教师" not in text and "实验室 A" not in text
    assert workbook["课表目录"]["A3"].hyperlink is not None
    workbook.close()
    with zipfile.ZipFile(output / "完整备份.paike-backup") as archive:
        assert "manifest.json" in archive.namelist()
    before_entries = payload["state"]["data"]["entries"]
    restart = run("重启恢复", [wait("loaded"), expect("scheduled", 10), expect("binding", "synced")])
    assert restart["state"]["data"]["entries"] == before_entries
    local = run("局部重排", [
        wait("loaded"),
        {"op": "edit", "table": "courses", "row": 0, "col": 4, "value": "调任教师"},
        {"op": "save"}, wait("saved"), expect("uiPage","data"),
        {"op": "solve", "mode": "local"}, wait("candidate"),
        {"op": "stop"}, wait("idle"),
        {"op": "adopt"}, wait("schedule"), wait("synced"), expect("hardConflicts", 0),
    ])
    assert len(local["state"]["data"]["entries"]) == 10
    custom=output / "学校自定义模板.xlsx"
    book=Workbook();sheet=book.active;sheet.title="学校格式"
    sheet["H20"]="模板保留标记";sheet["H20"].font=Font(name="宋体",bold=True,color="C0504D")
    sheet.row_dimensions[20].height=32;sheet.column_dimensions["H"].width=22
    book.save(custom);book.close()
    template_output=output / "自定义格式课表.xlsx"
    run("自定义模板", [wait("loaded"),path("template",custom),wait("idle"),
        {"op":"templateSave"},wait("idle"),expect("templateCount",1),
        {"op":"exportOptions","types":["class"],"index":False},path("publish",template_output),wait("synced"),expect("sheetCount",2)])
    book=load_workbook(template_output)
    assert len(book.sheetnames)==2
    for sheet in book:
        assert sheet["H20"].value=="模板保留标记" and sheet["H20"].font.bold
        assert sheet.row_dimensions[20].height==32 and sheet.column_dimensions["H"].width==22
    book.close()
    restored = run("备份恢复", [wait("loaded"), path("restore", output / "完整备份.paike-backup"), wait("loaded"), expect("scheduled", 10), expect("hardConflicts", 0)])
    assert restored["state"]["data"]["entries"] == before_entries
    report.update(passed=True, classes=2, lessons=10, sheetCount=6,
                  verified=["空白首次启动", "真实Excel导入", "应用内中文任课修改", "自动排课",
                            "合法目标调课", "撤销恢复", "默认发布目录", "显示设置写入Excel",
                            "备份与恢复", "重启保留", "局部重排", "停止搜索", "自定义模板上传映射预览发布与样式保留"])
    if args.large:
        large_file=output / "全校353张工作表.xlsx"
        large=run("60班完整流程", [wait("loaded"), {"op":"demo"}, wait("loaded"),
            {"op":"checkpoint","name":"60班数据已加载"}, {"op":"solve","mode":"quick"}, wait("candidate"),
            {"op":"checkpoint","name":"首个可行方案"}, expect("candidateConflicts",0),
            {"op":"stop"}, wait("idle"), {"op":"adopt"}, wait("schedule"), expect("scheduled",1800),
            {"op":"exportOptions","types":["all","class","teacher","classroom","venue"],"index":True},
            path("publish",large_file),wait("synced"),expect("sheetCount",353),
            {"op":"swap"},wait("idle"),wait("synced"),expect("hardConflicts",0),
            {"op":"checkpoint","name":"60班调课与353张表同步完成"}], data_name="60班资料")
        book=load_workbook(large_file,read_only=True)
        assert len(book.sheetnames)==353
        assert len([name for name in book.sheetnames if name.startswith("全校")])==1
        book.close()
        report["large"]={"classes":len(large["state"]["data"]["classes"]),"teachers":len(large["state"]["data"]["teachers"]),"lessons":1800,"sheets":353,"events":large["events"]}
    (output / "验收结果.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    # CI may redirect Windows stdout through an ANSI codepage. The saved report
    # remains UTF-8; keep console output portable after all validations succeed.
    print(json.dumps(report, ensure_ascii=True, indent=2))


if __name__ == "__main__":
    main()
