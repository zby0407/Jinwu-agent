---
id: kb_data_source_swpc_flare_forecast_archive_001
type: data_source
title: NOAA/SWPC耀斑概率预报存档
source_type: dataset_doc
source_ref: "SWPC https://www.swpc.noaa.gov/products/report-and-forecast-solar-and-geophysical-activity ; NCEI https://www.ngdc.noaa.gov/stp/space-weather/swpc-products/daily_reports/reports_solar_geophysical_activity/ 1998/01/19980101RSGA.txt、2024/12/20241231RSGA.txt ; Leka et al. 2019 10.3847/1538-4365/ab2e12 §2.1、A.12、B.2; Camporeale & Berger 2025 10.1029/2025SW004546 §§2–4"
confidence: high
status: canonical
valid_range: NOAA/SWPC RSGA 逐日全日面 Class M、Class X；不外推至单区或其他业务产品
related_ids: [kb_concept_flare_forecast_target_001, kb_experiment_paradigm_flare_baselines_001, kb_experiment_paradigm_probabilistic_calibration_001]
---

SWPC 的 Report and Forecast of Solar and Geophysical Activity（RSGA）按日发布，实际签发、验证日与提前量分列；不是从签发时滚动 24/48/72 小时。NCEI 归档和业务页是同一产品的两条入口。

## 读一份跨年报告

通常 22 UTC 签发。读取 :Issued: 及第 III 节日期、Class M 和 Class X 的三列百分数。2024-12-31 22Z 档给 2025-01-01 至 03 的 M 80/80/70、X 25/25/15；第一日验证窗从次日 00Z 起算。1998-01-01 档同样列次日起三天，01 是 1%，不是 1。留原文、版本、下载日、哈希；检查跨年及缺档，不假设格式和覆盖永远相同。

## 先定事件，再比概率

- Camporeale & Berger（2025）在 1998–2024 年按 UTC 日分别验证 M、X 类是否出现，与既往活动、气候率和简单统计模型比较。部分分数有优势仍可能漏掉很多 X 事件；按提前量、活动水平和指标分报。不要把几乎总报低概率的高准确率解释为高召回。
- 若目标为 ≥M1，先核原产品是否已含 X。分开的 M 与 X 可以同日发生，求并集须扣除交集；交集未知不能直接相加。Leka 等（2019）比较的是共同全日面阈值和时窗，NOAA 参评产品并非直接照抄 RSGA，其缺报惩罚也不同于仅取交集。
- 对每个签发时刻记录缺报、跨午夜归日规则（起或峰）、目标覆盖。报告共同日期评分与全日历缺报情景；不得用未来讨论稿补报，或与单区条件概率直接排榜。
