---
id: kb_concept_instruments_iris_zero_001
type: concept
title: IRIS 小速度测量：整缝参考会吸收真实流动吗？
source_type: literature
source_ref: "instruments106 https://iris.lmsal.com/itn26/iris_level2.html https://iris.lmsal.com/itn26/calibration.html §3.1 HDU 与缺帧；§§5.1–5.4 波长、辐射及配准; instruments105（限摘要） doi:10.1017/CBO9781316036570.015 第12章 pp.265–303 章摘要; instruments132（限摘要） doi:10.1007/s11207-018-1364-8 摘要，仪器定标项目; instruments149（限摘要） doi:10.1088/2041-8205/797/2/L14 摘要，IRIS 与 RHESSI"
confidence: medium
status: canonical
valid_range: 有 O I 或 Ni I 参考窗的 IRIS Level 2；只讨论视向速度零点
related_ids: ["kb_data_source_instruments_iris_hdu_001", "kb_concept_instruments_eis_drift_001", "kb_experiment_paradigm_instruments_fe_delay_001"]
---

谱线的位置、宽度与不对称不是三个独立速度测量。ITN26 指出自动波长标定依赖沿整条缝平均的参考线；磁通浮现等大范围视向流可偏移平均。FUV 的 O I 135.560 nm、NUV 的 Ni I 279.9474 nm 是可检查的参考，不保证在任意视场静止。

先报告相对参考的线心差与红移正号，保留所取静止波长及空气或真空约定。按时段在避开强流的参考区重定零点，与全缝零点和另一可用参考比较；逐缝查看残差是否随观测时间或位置成条带。宽、偏斜或多峰时同时报峰位、质心与拟合差，不能把形状改变都算作整体平移。

若流向在可信零点间翻转，给相对移位和系统范围，不断言上下行。即便大红移可信，环顶附近向下出流、结构回缩与沿视线叠加仍要靠成像和多线观测区分。
