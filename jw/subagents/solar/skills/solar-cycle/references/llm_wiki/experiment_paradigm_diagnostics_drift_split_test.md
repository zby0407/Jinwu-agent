---
id: kb_experiment_paradigm_diagnostics_drift_split_test_001
type: experiment_paradigm
title: 基频内的分裂比能否解释谐波内的分裂比
source_type: literature
source_ref: "diagnostics106 doi:10.1051/0004-6361:20011067 §2.1、图1a–c; diagnostics107 doi:10.1051/0004-6361:20021413 §§1–2，式(1)–(3); diagnostics108 doi:10.1088/0004-637X/812/1/52 §§2–4，式(1)–(3)、表1; diagnostics117 doi:10.1016/j.asr.2025.10.006 作者稿 §§1–2、3.3，图1、式(1)、附表 A.1–A.2（p.17）"
confidence: medium
status: canonical
valid_range: Devi 等 RSTN 双阶分裂样本；下列配对窗与分组是拟议复核，不是已完成的检验
related_ids: ["kb_concept_diagnostics_drift_harmonics_001", "kb_concept_diagnostics_drift_split_001", "kb_mechanism_diagnostics_drift_compression_001"]
---

若基频和谐波都采到同一个压缩层的两侧，同时刻的两组高低带频比应接近。检验的难点是：即使各事件完全无关，集中在窄区间的频比也会显得接近。因此不仅要比两组的差，还要问同一事件的配对是否优于常数和乱配。

1. 以 Devi 等作者稿表 A.2 的 44 行为样本，用表 A.1 的日期与起始时刻区分同日多次爆发。分别算两阶的起始高带除以低带，只配取时差不超过 60 秒者；终点另做。先查高带是否高于低带，例如 2014-08-01 谐波起点两列为 70、72 MHz，顺序异常，隔离待核，不擅自互换。
2. 用 2010–2013 年确定基线和规则，2014–2017 年按日整组留出。对留出事件，用本事件基频比估计谐波比，对照开发期谐波比中位数及在留出期跨日乱配的基频比。三者取相同有效样本，报绝对误差中位数、有效事件数及按日配对重抽区间。
3. 若对常数的误差改善区间含零、未优于乱配，或改为 30 秒配对后结论反转，停止声称存在事件特异一致性。有效日太少则记证据不足。即便通过，也未排除两个上游发射区同时产生基谐波；要裁决压缩解释仍需独立跃变测量。
