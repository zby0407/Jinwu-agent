---
id: kb_experiment_paradigm_atmosphere_redtest_001
type: experiment_paradigm
title: 回落事件对平均红移的贡献：遮罩、基准与残余
source_type: literature
source_ref: "doi:10.1051/0004-6361/202040014 （摘要）; doi:10.3847/1538-4357/ad50d5 （摘要）; doi:10.1088/0004-637X/718/2/1070 （摘要）; https://iris.lmsal.com/itn26/calibration.html ITN26 §5 Wavelength Calibration、Radiometric Calibration"
confidence: medium
status: canonical
valid_range: IRIS 定点或可逐曝光匹配的扫描；有独立色球时序
related_ids: ["kb_mechanism_atmosphere_returnflow_001", "kb_data_source_atmosphere_irisl2_001"]
---

先用 Hα 或 Ca 的翼形和向根部位移标出候选，不以 Si IV 红移选事件。切分以整块网络和观测日为单位；开发集确定时空容差，留出集保留所有可用曝光。用安静参考区核验波长零点；若整条狭缝都有流，必须给零点漂移的范围。

先积谱再取质心，并另报逐时等权速度均值。比较遮掉候选前后两种红移改变量，对照同磁环境、同覆盖时长的随机窗口及蓝翼上行事件。分块重抽，改变光谱分量数、对齐偏差和弱线掩膜。把遮罩本身削掉亮峰的效应与多普勒方向分开。

若候选遮罩不比随机遮罩多消除红移，或剩余红移仍稳定占主导，则不支持「已检测回落主导」。若只在积谱质心上减少，可报告辐射加权贡献，不能据此换算回落质量分数。
