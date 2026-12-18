---
id: kb_data_source_hemispheric_sunspot_001
type: data_source
title: 南北半球太阳黑子活动数据（SILSO Hemispheric与RGO/USAF）
source_type: dataset_doc
source_ref: "SILSO Hemispheric Sunspot Number v2.0 (https://www.sidc.be/SILSO/datafiles); Royal Greenwich Observatory / USAF-NOAA Sunspot Area Archive"
confidence: high
status: canonical
valid_range: 1992年1月起SILSO v2.0官方南北半球黑子数（SC22末至今）与1874年起RGO/USAF半球黑子面积记录
related_ids: [kb_concept_hemispheric_asymmetry_001, kb_concept_hemispheric_asymmetry_index_001, kb_data_source_silso_001, kb_experiment_paradigm_hemispheric_asymmetry_001]
---

太阳南北半球分立活动数据主要来源于两套互补归档：

- **SILSO v2.0 半球黑子数（`SN_m_hem_V2.0` / `SN_ms_hem_V2.0`，1992–今）**：与总黑子数严格加和一致（$S_N + S_S = S_{\mathrm{tot}}$），完整覆盖 SC23、SC24 与 SC25，是近期半球不对称与双峰诊断的标准产品。
- **RGO / USAF-NOAA 黑子面积归档（1874–今）**：按日球纬度记录黑子群位置与面积（百万分之一日半球面积 $\mu\mathrm{Hem}$），可追溯自 SC12 起的百年半球不对称与蝴蝶图演化；需注意 1976 年由格林尼治（RGO）切换至 USAF/NOAA 后存在约 1.4 倍面积定标系数跳变，跨 1976 年拼接必须做定标修正。

## 使用边界

SILSO 半球序列仅有约 3 个完整活动周，不可仅凭 3 个周期推断百年半球规律；跨 1976 年使用黑子面积序列必须声明 RGO→USAF 定标因子。
