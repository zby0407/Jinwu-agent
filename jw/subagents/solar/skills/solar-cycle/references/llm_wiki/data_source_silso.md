---
id: kb_data_source_silso_001
type: data_source
title: SILSO国际太阳黑子数
source_type: dataset_doc
source_ref: "WDC-SILSO, Royal Observatory of Belgium V2.0: https://www.sidc.be/SILSO/infosnmtot ; https://www.sidc.be/SILSO/infosnmstot ; https://www.sidc.be/SILSO/cyclesmm"
confidence: high
status: canonical
valid_range: 总黑子数日值自1818年、月均值自1749年、年均值自1700年；具体以所用SILSO版本说明为准
related_ids: [kb_concept_sunspot_cycle_001, kb_concept_proxy_relationship_drift_001, kb_experiment_paradigm_backtest_001]
---

国际黑子数是太阳表面活动的计数指标，不是磁通或耀斑能量。预测活动周峰值先分离输入、真值和签发日。月峰、峰年年均、日最大不能互换，南北序列也不是总数的两个独立副本。

## 可用输入：SILSO 月均总黑子数 V2.0

读 SN_m_tot_V2.0.csv（1749 年 1 月起，分号分隔）：年、月、十进制年、月均总数、台站输入标准差、观测数、定稿标志。用年月连接；第 5 列不是月均标准误，第 6 列不是独立活动周数。缺测 -1 不能当零；1824 年 2 月为历史插值。CSV 的 1 表示定稿、0 暂定；TXT 相应为留空、星号，不能对 TXT 简单按空白切分后把缺列当缺测。

## 事后目标：平滑月峰与峰时

SILSO 的 13 个月居中平滑对首尾月各取半权，中间 11 月各一份，再除以 12。首尾六个月没有平滑值（第 4–6 列为 -1）。以 cyclesmm 的 V2.0 编号、极小与极大年月和 SN 核对；例如第 24 周峰值为 2014 年 4 月的 116.4，不能把这个平滑值当作当月已知输入。

历史签发日只用已发布版本；即使滞后六个月仍要核实际发布时间。保存下载日、内容校验值、暂定标志和修订快照；只有当前文件时写“按今天版本截断的回算”。另跑暂定值剔除、双峰取舍敏感性；目标未定不纳入最终误差。按 SILSO 页所列许可与署名要求使用。
