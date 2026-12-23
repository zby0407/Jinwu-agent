---
id: kb_experiment_paradigm_sep_warning_001
type: experiment_paradigm
title: SEP 预警提前量：质子首次越阈与全天候对照
source_type: literature
source_ref: "P58 doi:10.1016/j.asr.2022.08.006; P59 doi:10.1029/2018sw001915; P60 doi:10.3847/1538-4365/ad0a6c; S33 https://www.swpc.noaa.gov/products/goes-proton-flux; S35 https://ccmc.gsfc.nasa.gov/challenges/sep/validation/; P47 doi:10.1198/016214506000001437"
confidence: medium
status: canonical
valid_range: GOES proton event onset and lead time；回放设计，不签发实际预警
related_ids: [kb_concept_sep_thresholds_001, kb_mechanism_sep_transport_001, kb_data_source_goes_protons_001, kb_concept_sun_earth_events_001]
---

比较耀斑触发与全天候预报时，问题是事件开始前能否发出有效预警，不是次日是否仍有高通量。Whitman 等的 pre/post 是相对太阳爆发；Ali 等的日标签可包含持续事件，不能当作独立起始次数。

A flare-triggered SEP warning system can miss solar proton events before it even issues a forecast. Include quiet periods and untriggered onsets when evaluating all-clear performance.

1. 示例采用 Zhong 等协议：主 GOES >10 MeV 五分钟积分质子通量连续三点 ≥10 pfu 取首点，末次达标后连续 6 h 低于阈值才确认结束。跨缺测区间的起始判未知；另以替代目录的去尖峰、短间隔合并规则检验敏感性。不同能道分别建表，不拿高能道标签补低能道缺口。
2. 按连续年份滚动，整次事件与相邻窗口不跨集。每小时发布未来 24 h 新事件概率；触发组仅在当时已接收的耀斑通知后发布同窗预测，记录无触发事件。用已到达的软 X 射线与质子历史，禁止未来峰值、最终注量或第三点确认回填。以训练期基率、近期通量趋势作基线；活动中续警另算。
3. 合并同一次连续告警，每次有效预警只配一个窗内起始，先按时间取首次有效签发。提前量 = 起始首点 − 实际发布时间；非正值不算提前，单报迟报。全监测期计漏报、空报、安静期告警时长占比和提前至少 1 h 的事件比例；命中子集再报提前量分位数。仅在共同签发窗比概率 Brier 与可靠性，按事件组及安静时间块重抽。缺历史发布时间、负例或换星一致性，停止业务增益结论。
