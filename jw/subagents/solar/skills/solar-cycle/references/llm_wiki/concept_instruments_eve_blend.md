---
id: kb_concept_instruments_eve_blend_001
type: concept
title: EVE 的线窗变亮：混线、连续谱还是目标离子？
source_type: literature
source_ref: "instruments112 https://lasp.colorado.edu/eve/data_access/eve_data/products/level2/EVE_L2_V8_README.pdf 2024-06-13 pp.3–7、表1–4及11–12、SpectrumUnits; instruments143（限摘要） doi:10.3847/0067-0049/223/1/4 摘要，74 次耀斑; instruments148（限摘要） doi:10.1017/S1743921316002234 摘要，会议卷标年2015、在线2016; instruments101（限摘要） doi:10.1017/CBO9780511585968.006 第5章 pp.119–163 章摘要"
confidence: medium
status: canonical
valid_range: V8 EVL 积分窗及同期 EVS，适用于全日面相对变化
related_ids: ["kb_data_source_instruments_eve_level_001", "kb_concept_instruments_response_001"]
---

EVL 的线强是指定窗口的积分。README 表12前说明未去背景光谱和混线，BLENDS 也只是部分清单。因此 NAME 是窗口标识，不是已分离的离子发射。论文用多条 EVE 谱线构造耀斑热力学时序图，说明可研究不同窗口的演化；图上的热排序不是同一团物质一路冷却的直接轨迹。

建议把问题分成两次扣除。先在 EVS 对同一时刻试两侧窄窗与局部连续谱模型，比较重积分与 EVL；再用事件前后安静时段各估全日面基线。前一项处理谱背景，后一项处理时间背景，不能互相代替。记录波长步长、缺测、可能共变的邻线和基线漂移，另用成像排除同时发生的其他源。

LINE_PRECISION 是计数率传播项，LINE_ACCURACY 已含标定等总不确定度，二者是分数，不能当两列独立绝对误差相加。若峰序随背景窗反转或两源同时活动，保留窗口变化与范围，撤回离子延迟及单源归因。
