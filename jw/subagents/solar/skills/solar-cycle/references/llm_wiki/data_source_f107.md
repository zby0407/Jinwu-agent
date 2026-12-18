---
id: kb_data_source_f107_001
type: data_source
title: F10.7射电流量数据产品（DRAO/Penticton与NOAA SWPC）
source_type: dataset_doc
source_ref: "Tapping 2013, Space Weather 11, 394-406, doi:10.1002/swe.20064; Natural Resources Canada DRAO / NOAA SWPC F10.7 archive"
confidence: high
status: canonical
valid_range: 1947年2月至今2800 MHz（10.7 cm）全日面太阳射电流量；必须显式区分Observed、Adjusted（1 AU）与URSI Series D三种口径
related_ids: [kb_concept_f107_flux_001, kb_concept_proxy_relationship_drift_001, kb_experiment_paradigm_indicator_drift_001]
---

F10.7 厘米（2800 MHz）太阳射电流量由加拿大国家研究委员会（NRC）自 1947 年连续观测（1947–1991 年渥太华/阿冈昆，1991 年起迁至不列颠哥伦比亚省 Penticton DRAO），单位为太阳流量单位 $1\text{ sfu} = 10^{-22}\text{ W\,m^{-2}\,Hz^{-1}}$，是空间天气与热层大气密度建模中最长、定标最稳健的单一物理射电记录。

## 三种口径与必查偏差

- **Observed Flux**：地球轨道实际距离观测值，受日地距离椭圆轨道约 $\pm 3.3\%$ 的年周期调制（热层/电离层响应研究用）。
- **Adjusted Flux**：归算至 1 AU 的太阳本征辐射值（**太阳物理与黑子数漂移研究必须使用 Adjusted 口径**，避免把地球公转调制误判为太阳信号）。
- **URSI Series D**：按 0.9 缩放的历史绝对定标序列，不可与未缩放的 Adjusted/Observed 混拼。
- **已知边界**：1991 年台站迁移与早期极小期记录存在少量缺测及射电爆发尖峰（通常取当日 20:00 UT 宁静值）；极小期基底约 65–70 sfu，无黑子期间仍存在物理下限而非零值。
