---
id: kb_data_source_solar_wind_omni_001
type: data_source
title: L1 实时太阳风与高分辨率 OMNI 的时移、坐标和质量
source_type: dataset_doc
source_ref: "S31 https://omniweb.gsfc.nasa.gov/html/HROdocum.html; S32 https://www.swpc.noaa.gov/products/real-time-solar-wind; S26 https://github.com/NASA-IMPACT/SuryaBench/; https://www.spaceweather.gov/news/solar-wind-data-and-display-changes"
confidence: medium
status: canonical
valid_range: SWPC 实时产品与 SPDF 弓激波鼻端回顾产品不可静默混用
related_ids: [kb_concept_solar_wind_targets_001, kb_experiment_paradigm_solar_wind_recurrence_001, kb_data_source_kp_dst_001, kb_experiment_paradigm_geomagnetic_response_001]
---

SWPC Real-Time Solar Wind（RTSW）反映上游观测。2026-06-30 变更公告列 SOLAR-1 为主、ACE 为备，停止接入 DSCOVR；历史研究的主星不等于当前主星。按时段、数据类保存实际供数航天器及切换、位置、观测时间、下传或首次可见时间，磁场和等离子体分别记质量与延迟。active 标志不替代质量标记。

SPDF 高分辨率 OMNI 的 1 min / 5 min 数据已按传播估计移到地球弓激波鼻端，用于回顾对齐。核对磁场与等离子体来源码、时间偏移及其质量、速度及速度矢量（km/s）、质子密度（cm⁻³）、温度（K）、磁场分量（nT）。先依各字段字典置空填充值再平均，报告有效点数。GSE 与 GSM 的 By、Bz 不可直接拼接；磁层输入明确取 GSM，转换须有时标和坐标元数据。

建议对照一段共同时期，先核时移方向、相位面假设及乱序、间断，再按目标时间重采样。已平移的 OMNI 不再叠加 L1 飞行时间，也不证明上游观测在签发时已取得。SuryaBench 的 Solar Wind Forecasting 提供 OMNI 标签及切分代码入口；先钉版本、查窗口及重叠，不借用同库耀斑标签或成绩。
