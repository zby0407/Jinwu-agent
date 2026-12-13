---
id: kb_verifier_probe_json_canonical_check_001
type: verifier_probe
title: 可执行探针：JSON 规范形检查
source_type: dataset_doc
source_ref: "llm_wiki/verifier_probe_json_canonical_check.md"
confidence: high
status: canonical
valid_range: 任何以 JSON 持久的结构化知识产物（suite 定义、self_test 样例、repro 数据切片、台账导出）
related_ids: []
---

## purpose

检查一个 JSON 工件是否已经是项目的规范存储形（键排序、紧凑分隔符、无多余空白）。
所有以 JSON 持久的结构化知识——suite 口径定义、self_test 样例、repro_data 数据切片、
导出的台账——都必须写成这种形式，Agent 在导入或信任一个工件前可以用本探针先行验证。

## script

import json
import sys
from pathlib import Path


def main() -> int:
    if len(sys.argv) != 2:
        print("usage: probe.py <file.json>", file=sys.stderr)
        return 2
    raw = Path(sys.argv[1]).read_text(encoding="utf-8")
    try:
        value = json.loads(raw)
    except json.JSONDecodeError as exc:
        print(f"invalid json: {exc}", file=sys.stderr)
        return 1
    canonical = json.dumps(
        value, ensure_ascii=False, sort_keys=True, separators=(",", ":")
    )
    if raw.strip() == canonical:
        print("canonical")
        return 0
    print("non-canonical")
    return 1


if __name__ == "__main__":
    raise SystemExit(main())

## self_test

{"argv": ["sample.json"], "expect_exit_code": 0, "expect_stdout_contains": "canonical", "files": {"sample.json": "{\"a\":1,\"b\":2}"}}

## expectations

退出码 0 且 stdout 含 "canonical" 表示工件已是规范形；退出码 1 表示可以解析但需要重序列化
（或 JSON 解码失败，原因在 stderr）；退出码 2 是用法错误。探针只读 argv 指定的一个文件，
不写任何内容。

## notes

纯标准库实现。最小自测样例用内联 files 提供输入，因此自测不依赖任何任务工作区状态。
