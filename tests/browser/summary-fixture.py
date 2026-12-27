#!/usr/bin/env python3
"""
[INPUT] 隔离原生消息主机的合成网页和视频请求
[OUTPUT] 本机 CLI 与模型格式的合成回执
[ROLE] 不发网络请求，不使用真实工作区，仅供小煤球集成测试
"""
import json
import sys
from pathlib import Path

args = sys.argv[1:]
if args[0] == "exec":
    source = sys.stdin.read()
    assert "北方吹来的风" in source and "未发送草稿" not in source
    Path(args[args.index("-o")+1]).write_text(json.dumps({
        "reviewed_complete": True, "summary_markdown": "## 本地测试\n\n**海岸**记录",
    }))
elif args[:2] == ["content", "prepare-summary"]:
    assert args[args.index("--max-cost")+1] == "0"
    req = {"source_fingerprint": "fixture", "template_instructions": "简短", "title": "测试节目"}
    if args[2].startswith("https://www.bilibili.com/"):
        assert args[2].endswith("?p=2")
        assert args[args.index("--source-id")+1].endswith("-p2")
        req["source_id"] = args[args.index("--source-id")+1]
        extracted = {"kind":"transcript","segments":[{"text":"这是第二集的验证字幕"}]}
    else:
        assert Path(args[2]).resolve() == Path.cwd()/"webpage.txt"
        extracted = {"kind":"article","text":Path(args[2]).read_text()}
    Path("request.json").write_text(json.dumps(req))
    Path("extraction.json").write_text(json.dumps(extracted))
    print(json.dumps({"code": "waiting_summary", "data": {
        "summary_request":str(Path("request.json").resolve()),
        "extraction":str(Path("extraction.json").resolve()),
    }}))
elif args[:2] == ["content","write-summary"]:
    item = json.loads(Path(args[args.index("--submission")+1]).read_text())
    assert item["reviewed_complete"] and item["source_fingerprint"] == "fixture"
    print(json.dumps({"ok":True,"data":{"title":"测试网页","summary_markdown":item["summary_markdown"]}}))
else:
    raise RuntimeError("意外的外部调用")
