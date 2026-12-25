---
id: kb_data_source_goes_flare_catalog_001
type: data_source
title: NOAA/NCEI GOES耀斑事件报告
source_type: dataset_doc
source_ref: "SWPC https://www.swpc.noaa.gov/products/goes-x-ray-flux ; NCEI GOES 8–15 XRS README 2025-10-28 §§3,5–6 https://www.ncei.noaa.gov/data/goes-space-environment-monitor/access/science/xrs/GOES_1-15_XRS_Science-Quality_Data_Readme.pdf ; GOES Flare Report ReadMe 2026-06-10 §§1–5 https://data.ngdc.noaa.gov/platforms/solar-space-observing-satellites/goes/goes16/l2/docs/GOES_Flare_Report_ReadMe.pdf ; https://www.ngdc.noaa.gov/stp/space-weather/swpc-products/daily_reports/solar_event_reports/docs/SolarEventReport.pdf p.2"
confidence: high
status: canonical
valid_range: 当前复合报告覆盖GOES-08至GOES-19的科学质量事件，具体年份、卫星和更新状态以下载产品元数据为准
related_ids: [kb_concept_goes_flare_class_001, kb_concept_flare_event_association_001, kb_concept_forecast_time_availability_001]
---

构造 GOES 耀斑标签先选时钟和产品。SWPC 实时 XRS 曲线、旧版 Solar Event Reports 与 NCEI 科学质量复合报告并非独立探测，也不是历史上同时可见的三张表。记录来源、版号、卫星、时间制、校准、覆盖和修改时间。

## 从通量到事件

- SWPC 产品给 1 分钟均值，XRS-A 为 0.5–4 Å，B 为 1–8 Å。分级用 B 的分钟峰值（M1.0 为 10⁻⁵ W m⁻²），不是积分能量。业务起点为满足连续四分钟陡增条件的第一分钟，终点为回落到背景与峰值中间；缓升事件可有人工记录。峰高只有事后才知道，切勿用起时回填当时可见的峰级。
- GOES 8–15 科学版说明 §§3.1–3.2：只有仍含旧业务缩放的 A、B 才分别除以 0.85、0.7；科学版已移除，16–19 未施加。按各文件时间原点和单位解码，逐代、逐采样率查质量位及填充值，饱和单列。比较跨代基率时先重算门槛附近翻转率，不要再次缩放科学版或直接换算等级字符串。

## 三种时间、两类编号

NCEI Flare Report 的 time 是峰时，start_time/end_time 是起止；flare_id 依起时编号，不等于 event_id_swpc。用 xrsb_irrad、flare_class 和卫星、饱和旗标检查临界例；active_region 来自 SWPC，区号可能缺失。CSV 时间文本与 NetCDF 秒需统一到 UTC。复合表有追改及跨星匹配规则，不把同一事件重复计为多个标签。

旧 SWPC 每日表按 Begin 的 UTC 日归档，Max/End 早于 Begin 要查跨午夜；//// 表缺，+ 标示多报中的代表，不能只取带 + 的 XRA 行。XRA 的 Loc/Frq 为波段而非位置。按事件号、起峰时、区号去重并保留不确定标识；无编号可纳入全日面核验，不自动给任一区正例或负例。无事件还要核观测完整性。
