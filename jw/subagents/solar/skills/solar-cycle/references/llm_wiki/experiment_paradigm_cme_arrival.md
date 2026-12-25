---
id: kb_experiment_paradigm_cme_arrival_001
type: experiment_paradigm
title: CME 到达检验：先判地球命中与未命中，再评激波到时
source_type: literature
source_ref: "P51 doi:10.1051/swsc/2018005; P52 doi:10.1029/2018sw001962; P53 doi:10.1029/2024sw003951; P47 doi:10.1198/016214506000001437; S28 https://izw1.caltech.edu/ACE/ASC/DATA/level3/icmetable2.htm; S30 https://ccmc.gsfc.nasa.gov/scoreboards/cme/earth/"
confidence: medium
status: canonical
valid_range: Earth impact and shock arrival verification；下列窗口为预注册示例，不是业务参数
related_ids: [kb_concept_cme_impact_001, kb_mechanism_cme_propagation_001, kb_data_source_cme_catalogs_001, kb_experiment_paradigm_solar_wind_recurrence_001, kb_concept_sun_earth_events_001]
---

问题：三维传播比匀速外推更能判断日冕物质抛射会不会打到地球、何时到吗？先固定目标为可归因的近地激波，另做 ICME 主体起点。以下为建议回放，不是论文实测成绩。

For coronal mass ejections, conditioning the shock arrival error on Earth hits hides misses and false alarms. Compare both the contingency table and the timing errors on common hits.

1. 对连续覆盖期全部合格 CME，在 C2 首现后 6 h 冻结当时已发布图像、方向、半宽、速度和背景风；迟报、资料不足或签发前已到单列。按年滚动训练、测试，追赶事件整组不跨界。比较训练期命中基率、同一几何筛选下的匀速外推与阻力传播；速度、距离、起算时刻统一。地球与传播轴夹角不超过预报半宽是锥模型判据，不是真值。阻力模型若只跟踪抛射物，须在训练段另估前沿差或改做主体检验，不能直接输出激波到时。
2. 例如查首现后 7 天内独立原位记录。按源区、前沿、合理飞行时段和原位跳变盲审，不看模型残差；一对一主分析，复合配对单报并改窗复查。有完备覆盖且未观测到关联目标才记负例。反向从激波表查未找到太阳源的漏检，单列系统覆盖，不重复算某次抛射的漏报。
3. 在已判定源全集列 hits、false alarms、misses、correct negatives，报命中率 H/(H+M)、空报比 F/(H+F)、弃权率和未知数。概率另报 Brier 损失均值 (p−y)² 与可靠性。只有双方共同命中才比较 shock arrival time 误差（预报减实测，正为晚到）、MAE 和分位数，另报各自命中样本及提前量；按事件组配对重抽。缺签发档案只能回顾性诊断；若排序随配对窗翻转或共同命中不足，不宣称更优。
