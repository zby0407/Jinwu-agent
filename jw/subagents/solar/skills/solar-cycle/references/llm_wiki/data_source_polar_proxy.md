---
id: kb_data_source_polar_proxy_001
type: data_source
title: 历史极区前兆代理数据（极区光斑与地磁aa指数）
source_type: dataset_doc
source_ref: "Sheeley 2008, ApJ 680, 1553; Muñoz-Jaramillo et al. 2012, ApJ 753, 146; Ohl 1976; Petrovay 2020, LRSP 17, 2; Solar Physics 2026 (doi:10.1007/s11207-026-02702-5)"
confidence: high
status: canonical
valid_range: 1868年起地磁aa指数与1906年起MWO极区光斑计数；属于间接代理而非直接磁像仪测量，须显式标注proxy身份
related_ids: [kb_data_source_polar_field_001, kb_concept_polar_field_observable_001, kb_concept_small_cycle_sample_001]
---

由于直接磁像仪极区观测仅始于 1976 年（4–5 个完整活动周），学界常用两类百年级历史代理将极区前兆序列延伸至 10 个以上活动周：

1. **极区光斑计数（Polar Faculae，MWO 1906–今 / HMI 连续谱延伸）**：高纬小尺度亮磁元与极区磁通高度线性相关（SC14–SC25），2026 年最新分析（`doi:10.1007/s11207-026-02702-5`）验证了 SC24–SC25 极区光斑与极区场的稳定对应，但早期底片目视计数受视宁度、观测者与底片定标影响。
2. **地磁活动前兆（aa / Ap / IDV 指数，1868–今）**：依据 Ohl 规则，太阳活动周下降期至极小期附近的地磁 aa 指数极小值或残余分量反映日球层开放磁通（与极区偶极场相关）；但地磁指数同时混杂 CME 瞬变扰动与高速太阳风流，散射明显大于直接极区场测量。

## 强制边界

所有使用极区光斑或地磁指数的研究必须显式标记为**极区代理（Proxy）**，报告其与 WSO/HMI 重叠期的标定残差，不得将其当作无误差的直接极区磁场观测。
