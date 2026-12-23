---
id: kb_experiment_paradigm_methods_cadence_001
type: experiment_paradigm
title: "磁图驱动步长过长会不会在光球上方制造电流"
source_type: literature
source_ref: "methods108 arXiv:1702.06808v1 摘要、§I Introduction and Main Result；结论 dt_sample（公开片段）; methods111 arXiv:1404.4027v2 摘要、§I PTD 梯度自由度; methods135 arXiv:0704.2921v1 摘要"
confidence: medium
status: canonical
valid_range: "小尺度涌现和快速移动磁元；边界更新时间不同于内部积分步长"
related_ids: ["kb_concept_methods_driver_001", "kb_experiment_paradigm_methods_tracking_001"]
---

Leake 等在已知演化的模拟里发现，12 分钟采样对某些缓变结构足够，对快速细结构却可产生频闪式跳动、过大电流和错误形态。他们用小双极区尺度 L 除以水平表观速度估算穿越时间，在所试复杂涌现中约为一分钟。应逐事件比较相邻帧位移与磁元宽度，不把该数值当通用合格线或积分稳定性条件。

用高频母序列固定空间网格、内部时间步和边界算子，另做抽帧、先按曝光平均再抽帧、低频帧间插值。用独立涌现片段定跟踪参数，在完整快慢事件上比较电流高分位、磁能注入及场线连接错配；错跟踪、磁元分裂和出视场单列。

若加密真实驱动可消除伪电流而只缩内部步长无效，支持输入欠采样。若误差总随底边裁切移动，优先排查边缘条件。插值只能构造路径，不能恢复两帧之间已消失的磁元。
