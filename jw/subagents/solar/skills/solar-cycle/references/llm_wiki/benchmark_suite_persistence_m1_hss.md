---
id: kb_benchmark_suite_persistence_m1_hss_001
type: benchmark_suite
title: 基准口径：持久性基线 M1+ 预报 HSS
source_type: dataset_doc
source_ref: "llm_wiki/benchmark_suite_persistence_m1_hss.md"
confidence: high
status: canonical
valid_range: 全日面 M1+ 24 小时二元预报的基线参照；事件定义与数据切片冻结在本页口径中
related_ids: [kb_concept_goes_flare_class_001, kb_concept_flare_forecast_target_001]
---

## purpose

为"次日是否至少发生一次 M1+ 软X射线耀斑"的二元预报提供持久性基线的参照口径：
固定 20 天事件表，基线把今天的 M1+ 状态当作明天的预测，度量用 Heidke 技巧分（HSS）。
任何新预报方法都应先在本口径下对照该基线报告技巧分，再讨论复杂度与泛化。

## suite

{"cases":[{"baseline_predicts_m1":true,"date":"2020-01-01","flare_m1_next_day":true},{"baseline_predicts_m1":true,"date":"2020-01-02","flare_m1_next_day":true},{"baseline_predicts_m1":true,"date":"2020-01-03","flare_m1_next_day":true},{"baseline_predicts_m1":true,"date":"2020-01-04","flare_m1_next_day":true},{"baseline_predicts_m1":true,"date":"2020-01-05","flare_m1_next_day":true},{"baseline_predicts_m1":true,"date":"2020-01-06","flare_m1_next_day":true},{"baseline_predicts_m1":true,"date":"2020-01-07","flare_m1_next_day":true},{"baseline_predicts_m1":true,"date":"2020-01-08","flare_m1_next_day":true},{"baseline_predicts_m1":false,"date":"2020-01-09","flare_m1_next_day":true},{"baseline_predicts_m1":false,"date":"2020-01-10","flare_m1_next_day":true},{"baseline_predicts_m1":true,"date":"2020-01-11","flare_m1_next_day":false},{"baseline_predicts_m1":true,"date":"2020-01-12","flare_m1_next_day":false},{"baseline_predicts_m1":true,"date":"2020-01-13","flare_m1_next_day":false},{"baseline_predicts_m1":true,"date":"2020-01-14","flare_m1_next_day":false},{"baseline_predicts_m1":false,"date":"2020-01-15","flare_m1_next_day":false},{"baseline_predicts_m1":false,"date":"2020-01-16","flare_m1_next_day":false},{"baseline_predicts_m1":false,"date":"2020-01-17","flare_m1_next_day":false},{"baseline_predicts_m1":false,"date":"2020-01-18","flare_m1_next_day":false},{"baseline_predicts_m1":false,"date":"2020-01-19","flare_m1_next_day":false},{"baseline_predicts_m1":false,"date":"2020-01-20","flare_m1_next_day":false}],"dataset":{"days":20,"description":"固定 20 天 M1+ 事件表；持久性基线把今天的 M1+ 状态当作明天的预测。","name":"persistence-m1-baseline-v1"},"metric":"heidke_skill_score","target":"次日是否至少发生一次 M1+ 软X射线耀斑"}

## script

import json
from pathlib import Path


def main() -> int:
    suite = json.loads(Path("suite.json").read_text(encoding="utf-8"))
    tp = fn = fp = tn = 0
    for case in suite["cases"]:
        observed = bool(case["flare_m1_next_day"])
        predicted = bool(case["baseline_predicts_m1"])
        if observed and predicted:
            tp += 1
        elif observed and not predicted:
            fn += 1
        elif predicted and not observed:
            fp += 1
        else:
            tn += 1
    denominator = (tp + fn) * (fn + tn) + (tp + fp) * (fp + tn)
    hss = round(2.0 * (tp * tn - fp * fn) / denominator, 6) if denominator else 0.0
    print(
        json.dumps(
            {"fn": fn, "fp": fp, "hss": hss, "metric": suite["metric"], "tn": tn, "tp": tp},
            sort_keys=True,
        )
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

## notes

口径以 suite 节的 SHA-256 指纹为准（由知识库代码重算，不接受手写值）。固定切片上
基线 HSS 恰为 0.4（TP=8, FN=2, FP=4, TN=6）。改尺子（增删用例、换度量）走
kb_caliber_change 的 measure 记录；只换打分实现走 method 记录；两种变更都保留
新旧口径与指纹的完整账目。
