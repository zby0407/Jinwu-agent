---
id: kb_data_source_noaa_solar_region_summary_001
type: data_source
title: NOAA Solar Region Summary
source_type: dataset_doc
source_ref: "SWPC https://services.swpc.noaa.gov/text/srs.txt ; NCEI Solar Region Summary pp.1–2 https://www.ngdc.noaa.gov/stp/space-weather/swpc-products/daily_reports/solar_region_summaries/docs/SolarRegionSummary.pdf ; Bobra et al. 2014 10.1007/s11207-014-0529-3 Fig.1"
confidence: high
status: canonical
valid_range: NOAA/SWPC日度太阳活动区摘要的存档覆盖；具体起始日期、发布时间和字段随产品版本核验
related_ids: [kb_concept_full_disk_active_region_forecast_001, kb_concept_flare_event_association_001, kb_data_source_hmi_sharp_001]
---

NOAA Solar Region Summary（SRS）是已编号活动区的日度业务快照，不是连续磁图。以原报 :Issued: 决定可用性；观测截止、位置推算时刻和实际发布时间分别存。例：20/2400Z 表示 21 日 00:00 UTC，不能在 00:00 就使用之后才签发的日报。srs.txt 滚动覆盖，验证历史需签发版档案。

## 解析和匹配

- 分开 I（有黑子）、IA（无黑子谱斑）、II（预期回归）。保留带前导零的区号及日期；Lo 为 Carrington 经度，不是距中央经线角。Area 是改正面积，单位百万分之一太阳半球；Z 为改进苏黎世型，LL 为经度跨度、NN 为黑子数、Mag Type 为磁型。
- 对齐 SDO/HMI 的 HARPNUM、NOAA 区号和 GOES 事件时，保留映射有效区间。Bobra 等图 1 的 HARP 2360 含 11650 与 11655；裁剪区不能默认一对一。核四位区号跨年代消歧、回归重编号、合并与拆分。对多对多和缺号各列未配比例，避免把同一事件复制给同框全部活动区。
- 以当时已知的类型、面积和既往耀斑作可解释基线；未发布、未编号、已知无区分开编码。新转入、临边和无编号事件单列，不能仅靠编号区样本评全日面召回。
