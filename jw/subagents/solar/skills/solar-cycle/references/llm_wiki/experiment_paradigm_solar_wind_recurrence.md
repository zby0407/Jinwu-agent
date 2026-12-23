---
id: kb_experiment_paradigm_solar_wind_recurrence_001
type: experiment_paradigm
title: 太阳风速度和高速流相位：27 天复现基线与 Bz 反证
source_type: literature
source_ref: "P56 doi:10.1029/1999ja000262; P57 doi:10.1002/swe.20040; S31 https://omniweb.gsfc.nasa.gov/html/HROdocum.html; S32 https://www.swpc.noaa.gov/products/real-time-solar-wind"
confidence: medium
status: canonical
valid_range: Solar wind forecast against 27-day recurrence；下列事件规则仅为可预注册方案
related_ids: [kb_concept_solar_wind_targets_001, kb_mechanism_coronal_hole_wind_001, kb_data_source_solar_wind_omni_001, kb_experiment_paradigm_cme_arrival_001, kb_experiment_paradigm_geomagnetic_response_001]
---

建议在每日 00 UTC 签发，逐小时预测未来 1–7 天的近地风速与高速流起点。签发时只用已到达的磁图、冕洞与上游快照。对每个目标时刻 t 比较训练段季节均值、最新可见值持续、V(t−27 天) 复现和候选模型。上一转也须当时已发布且同一参考位置；仅有事后 OMNI 时标为理想化回放。按连续整转滚动留出，跨边界窗口隔离，禁止用测试段互相关移动预测。

Solar wind speed skill relative to 27-day recurrence does not imply skill in high-speed stream timing or IMF Bz.

整 27 天是 648 h；复刻 Owens 等须另跑其 651 h 滞后、小时 OMNI 和 GSE 口径，不把两种复现混称。该文以持续至少两天、较先前增速至少 100 km/s 的增强为事件。其 Bz 结果不能直接移植到 GSM。

另一示例：每小时至少 75% 有效点，连续 6 h ≥500 km/s 且前一有效小时在阈下，以首小时为起点；边界已在流内、缺测跨越和短暂跌落另作标记。每个提前期内按时间顺序在 ±24 h 内一对一匹配，重复预测不重复计功。报逐提前期同样本 MAE、起点有符号偏差、命中、空报和漏报；预测早半天应记 −12 h，不能平移后只报相关。按整转重抽，改阈值和容差检验稳定性。

全时段主结果和事后剔除 ICME 的背景子集并列，后者不是实时筛选。另对 GSM Bz 与自身持续、上一转和训练基率比，报符号错判与南向持续误差。若只有速度增益、相位或 Bz 不稳，结论止于风速；若上一转不可见或关键时段缺测，报告覆盖缺口，不用填零维持优势。
