---
id: kb_data_source_diagnostics_image_eovsa_001
type: data_source
title: EOVSA 事件取数：总功率、相关谱与成像频窗
source_type: dataset_doc
source_ref: "diagnostics004 https://www.ovsa.njit.edu/wiki/index.php/EOVSA_Data_Products Introduction；Level 1 产品表及 Synoptic image bands and product versions; diagnostics013 doi:10.3847/1538-4357/aad0ef Gary 等 摘要、Fig.1–2 所述频窗处理"
confidence: medium
status: canonical
valid_range: EOVSA 公开说明与 SOL2017-09-10 论文处理；按日期重查供应和授权
related_ids: ["kb_concept_diagnostics_image_beam_001", "kb_concept_diagnostics_image_turnover_001", "kb_mechanism_diagnostics_image_electrons_001"]
---

研究“某条环的微波峰是否向高频移动”，要的是同一天区的一系列谱，而非全日总功率谱。按 UTC 日期从 EOVSA Data Browser 的 Coverage、Events 记下事件 ID、可下载项、处理版本与缺口。TP 是总功率，XP 为互相关类谱，后者受基线选择和源大小影响；两者均不能直接指定某个环。日常全日面图、事件多频图和可重成图的可见度分开登记。

Gary 等图 1 的 2017-09-10 总功率以 sfu 表示；论文成图把窗内信道合并，最低窗未校准，使用约 3.4–18 GHz 的 30 个窗，图 2 仅绘其中一部分。不能把今天的标称信道数填入那次拟合。逐帧读 FITS 频率、有效带宽、时间积分、单位、波束、标志和偏振轴；缺窗保留为空。

例如日常图 bd03 的窗号，v1.0 为 06–10，v3.0 为 05–10，不能只按波段名拼图。官方页说明预览与下载权限不同，下载需登记，校准可见度可能须另行申请。只有快视图就只作选样，不数字化色标作为绝对标定。
