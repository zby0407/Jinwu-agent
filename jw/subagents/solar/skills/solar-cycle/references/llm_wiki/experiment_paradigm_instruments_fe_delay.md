---
id: kb_experiment_paradigm_instruments_fe_delay_001
type: experiment_paradigm
title: IRIS Fe XXI 晚一轮扫描出现：物理延迟还是缝没扫到？
source_type: literature
source_ref: "instruments151（限摘要） doi:10.1088/0004-637x/799/2/218 摘要，2014-03-29 X 级耀斑; instruments149（限摘要） doi:10.1088/2041-8205/797/2/L14 摘要，IRIS 与 RHESSI; instruments106 https://iris.lmsal.com/itn26/iris_level2.html https://iris.lmsal.com/itn26/calibration.html §3.1 HDU 与缺帧；§§5.1–5.4 波长、辐射及配准; instruments147（限摘要） doi:10.1088/0004-637X/766/2/127 摘要，2011-02-16 核心"
confidence: medium
status: canonical
valid_range: 同时有 Fe XXI 1354 Å 窗、低层定位与连续成像的耀斑；个例不作固定延迟
related_ids: ["kb_concept_instruments_iris_zero_001", "kb_concept_instruments_slit_clock_001", "kb_experiment_paradigm_instruments_lag_window_001"]
---

2014-03-29 X 级耀斑研究在带上常见 Fe XXI 晚一轮扫描（该例约 75 秒）且可有空间偏置。另一个 IRIS 个例报告环顶附近大红移和足点蓝移。不能把不同部位的符号合并成单一速度，也不能把一次重复周期直接当成加热时间。

在未参与定阈的事件上，先用 SJI 及独立成像追踪亮带前沿，将逐缝曝光投到随前沿移动的孔径。仅对确实覆盖该位置、谱窗未截断且可检出同强度热谱线的前一次扫描判“未见”；饱和和缺缝记未知。用谱窗背景和窄成分拟合残差查验宽成分，红蓝移各做一次盲注入。

基线让热、冷辐射同步随前沿移动，套用真实扫描与阈值；比较留出事件的首检间隔分布、空间偏移和不可判率。若同步模拟就能产生所见时差，物理延迟未获区分；若多种扫描速度下仍有超出采样包络的正延迟，才支持进一步检验加热和离化时间。
