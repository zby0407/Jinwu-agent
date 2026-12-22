---
id: kb_experiment_paradigm_probabilistic_calibration_001
type: experiment_paradigm
title: 耀斑概率校准与可靠性检验
source_type: literature
source_ref: "Brier 1950 Monthly Weather Review 78 p.1 Eq.2 https://library.oarcloud.noaa.gov/docs.lib/htdocs/rescue/mwr/078/mwr-078-01-0001.pdf ; Murphy 1973 10.1175/1520-0450(1973)012<0595:ANVPOT>2.0.CO;2 摘要; Jolliffe & Stephenson 2e Ch.1 §§1.4–1.4.2"
confidence: high
status: canonical
valid_range: 二元GOES超阈值概率预测；校准集与最终测试集必须隔离
related_ids: [kb_experiment_paradigm_flare_baselines_001, kb_experiment_paradigm_rare_event_metrics_001]
---

耀斑概率校准问的是“预报为 p 的样本中，约有多大比例真的发生？”分辨率问这些组能否区分高低风险。例：若全体发生率恰为 5%，每次报 5% 看似可靠，却无法挑出高危日。排序好也不保证概率可靠。

## 可重算的概率评分

对固定时效、空间单元和阈值，观测 y 为 0 或 1。本项目取单事件 Brier score（BS）为 (p−y)² 的样本均值，越小越好。Brier 原文式 2 对所有互斥且穷尽类别求和；二分类同时计事件和补集时正好是这里两倍。比较前统一约定。概率 0.2 且事件发生，一行贡献 0.64，不是 0.04。

同测试行计算参照 BS_ref，参照概率只取各训练折气候率或预先定义的持续性概率。定义 BSS = 1 − BS/BS_ref，负值表示不如参照，分母为零则未定义。不要用测试集发生率替代实际可报基线。Murphy（1973）区分不确定性、可靠性和分辨率；不同基率测试集上较低 BS 不直接表示校准变好。

## 诊断和反证

训练内部保留较晚时段拟合校准器和业务阈值，测试保持自然基率。固定概率箱，逐箱列样本数、独立区数、平均概率、实况频率与按区或时间块重采样的不确定性；空箱不补零，稀疏高概率箱不靠平滑掩盖。连续概率分箱只作诊断，不能默认分箱分解精确重建原始 BS。比较校准前后 BS、可靠性曲线和 PR 排序，若只改善排序，不宣称概率可信度提高。
