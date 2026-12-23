---
id: kb_mechanism_methods_detrend_001
type: mechanism
title: "滑动平均相减如何在滤波截止附近制造准周期"
source_type: literature
source_ref: "methods129 arXiv:1606.05251v3 摘要、§II 图1说明; methods142 arXiv:1703.07294v1 摘要; methods134 arXiv:1410.2171v1 摘要、§I Introduction"
confidence: medium
status: canonical
valid_range: "近等间隔日冕时间序列；具体响应取决于窗形、边界和缺帧"
related_ids: ["kb_concept_methods_continuum_001", "kb_concept_methods_wavelet_001", "kb_experiment_paradigm_methods_qpp_test_001"]
---

设滑动均值算子为 M，分析残差相当于施加 I−M。在平移不变的序列内部，傅里叶振幅乘以一减均值窗的频响，功率乘其模方。原本随频率下降的连续谱再被压低低频，就可能在窗宽倒数附近形成凸峰。Auchère 等图 1 讨论了这种失真。

复核报告时恢复原始强度和窗宽，留一份不去趋势的有色背景拟合，再用数个预定窗重跑。将无周期但具有相似谱形的模拟光变穿过同一缺帧、端点补齐和滤波。若峰随窗宽移动且空模型也出现，不能称太阳有该特征时间。

不去趋势也有适用限度：急剧爆发包络会造成泄漏，过陡背景仍难分离。把趋势当待估部分和直接拟合原谱作为两条路径，并列灵敏度而非只选显著的一条。
