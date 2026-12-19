---
id: kb_concept_sunspot_number_proxy_001
type: concept
title: 太阳黑子数的物理含义与代理边界
source_type: literature
source_ref: "Clette et al. 2014, Space Science Reviews 186, 35-103; Clette & Lefèvre 2016, Solar Physics 291, 2629"
confidence: high
status: canonical
valid_range: Wolf/SILSO v2.0 相对太阳黑子数作为太阳磁通涌现历史代理；不直接等同于总磁通量或日冕EUV/X射线输出
related_ids: [kb_data_source_silso_001, kb_concept_f107_flux_001, kb_concept_proxy_relationship_drift_001]
---

国际太阳黑子数基于 Wolf 定义 $S_n = k(10 N_g + N_s)$，其中 $N_g$ 为黑子群数、$N_s$ 为单个黑子数、$k$ 为观测台站定标因子（SILSO v2.0 取消了传统的 0.6 缩放因子，使整体数值较 v1 提升约 $1/0.6 \approx 1.67$ 倍，并修正了 Waldmeier 跳变与 Locarno 漂移）。

## 物理含义与代理局限

- **物理对应**：黑子数反映穿出光球的强磁场活动区（典型场强 $>1500\text{ G}$）数量，是跨越四个世纪最连续的太阳环向磁通代理。
- **零点截断**：太阳活动极小期无黑子日（$S_n = 0$）时，小尺度网络磁场、谱斑与极区磁通依然存在，黑子数无法分辨不同极小期的背景磁活动差异。
- **非物理线性度**：黑子群权重 10 与单黑子权重 1 是经验构造，与黑子总面积、F10.7 流量及无符号总磁通呈非线性且随太阳周期微弱漂移的关系，因此严禁混用 SILSO v1 与 v2.0，也不得把黑子数直接当作总磁能或辐射通量。
