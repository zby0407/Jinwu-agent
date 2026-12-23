---
id: kb_concept_methods_wavelet_001
type: concept
title: "小波分析中的小波脊、影响锥和全图显著性"
source_type: literature
source_ref: "methods159 doi:10.1175/1520-0477(1998)079<0061:APGTWA>2.0.CO;2 摘要与图1b–c说明; methods129 arXiv:1606.05251v3 摘要、§II 图1说明; methods208 https://www.cambridge.org/core/books/wavelet-methods-for-time-series-analysis/A2018601E6907DE4953EEF7A5D0359E5/listing Percival & Walden 第3章 pp.41–55 Summary"
confidence: medium
status: canonical
valid_range: "有限长度连续小波图；尺度换成周期须绑定母小波"
related_ids: ["kb_experiment_paradigm_methods_coherence_001", "kb_experiment_paradigm_methods_qpp_test_001", "kb_experiment_paradigm_interior_sunwave_001"]
---

连续小波图用局域波形比较不同时间和尺度；离散正交小波系数与这种冗余时频图不能按同一独立样本数处理。尺度不是通用傅里叶周期，须记母小波、参数、采样间隔和换算。Torrence 与 Compo 图 1 的影响锥标记边缘效应，不是显著性轮廓。

先在图上遮去端点受影响区域，把长缺口两侧也作为边界做敏感性检查；报候选脊在可信区持续的时间和可见周数。逐点超过背景阈值只回答给定时刻与尺度的问题，不能直接涵盖扫描整图后挑出的最长脊。

用与数据匹配的有色连续谱生成零样本，每次重做填补、尺度搜索与选脊，比较最大连通面积或最长持续时间。若证据只来自受影响边缘或改变背景就消失，只列候选；漂移脊也可能是相邻短脉冲交替。
