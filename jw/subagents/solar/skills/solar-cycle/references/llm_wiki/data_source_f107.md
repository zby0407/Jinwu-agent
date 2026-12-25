---
id: kb_data_source_f107_001
type: data_source
title: F10.7射电流量数据产品（DRAO/Penticton与NOAA SWPC）
source_type: dataset_doc
source_ref: "NRCan/DRAO, About the solar flux data: https://www.spaceweather.gc.ca/forecast-prevision/solar-solaire/solarflux/sx-3-en.php ; Clette 2021 10.1051/swsc/2020071 摘要"
confidence: high
status: canonical
valid_range: 1947年2月至今2800 MHz（10.7 cm）全日面太阳射电流量；必须显式区分Observed、Adjusted（1 AU）与URSI Series D三种口径
related_ids: [kb_concept_f107_flux_001, kb_concept_proxy_relationship_drift_001, kb_experiment_paradigm_indicator_drift_001]
---

太阳 10.7 cm 射电流量 F10.7 与黑子数同受太阳活动调制，但不是线性计数器。加拿大 DRAO 的同一次观测可给出三列，不能把它们当独立观测或拼接成长序列。

- Observed：地球实际接收量，含日地距离调制，适合地球响应研究。
- Adjusted：归算到平均日地距离（1 AU），优先用于比较太阳本身与黑子数的关系。
- URSI Series D：Adjusted 再乘 0.9 的历史尺度。两列切换即可造成人工台阶；这不是通用的仪器漂移订正。

按 NRCan 说明识别儒略日、Carrington 周次、年月日及上述三列，单位 sfu（10⁻²² W m⁻² Hz⁻¹）。3–10 月三次测量为 17、20、23 UT，11–2 月为 18、20、22 UT。存时间和原始产品，别按行号指定时刻。比较可预先固定 20 UT；缺测不自动换成日均，标注爆发污染、缺日和所用聚合。另取 SWPC 产品须另核字段和时间。

Clette（2021）在 1947–2015 年发现日值与月、年均映射不同，无黑子期背景还随持续时间变化。不要强制过原点、套固定安静值或跨尺度照搬回归。先排除距离、采样和处理变化，再谈物理漂移。
