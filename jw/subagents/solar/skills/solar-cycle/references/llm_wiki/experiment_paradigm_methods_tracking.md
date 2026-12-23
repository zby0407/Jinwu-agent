---
id: kb_experiment_paradigm_methods_tracking_001
type: experiment_paradigm
title: "磁元寿命和消失率是分割算法制造的吗"
source_type: literature
source_ref: "methods135 arXiv:0704.2921v1 摘要; methods137 arXiv:1501.05000v1 摘要; methods108 arXiv:1702.06808v1 摘要、§I Introduction and Main Result；结论 dt_sample（公开片段）"
confidence: medium
status: canonical
valid_range: "小尺度视向磁图特征追踪；不是等离子体速度直接测量"
related_ids: ["kb_experiment_paradigm_methods_registration_001", "kb_experiment_paradigm_methods_cadence_001"]
---

DeForest 等以同一套 SOHO/MDI 数据比较四种跟踪代码，强调参数和选择会改变尺寸、强度及寿命统计。地图上一条轨迹终止，可能是阈值下穿、并合、越界、坏帧或被另一编号接管，不必代表磁通真正消失。

用静区噪声决定种子和生长阈值，在不相邻区域比较最近邻与面积重叠跟踪。保留分裂合并关系图、正负极性通量、可见视场和帧间隔；首末帧截断和出界标作删失，寿命按物理时间而非帧数计算。给真实背景注入会掠过、分裂和减弱的双极斑。

报告身份交换、寿命偏差、事件前后控制区净通量与总无符号通量。若所谓抵消随门限消失，或缺帧足以让磁元跨出搜索半径，不能把轨迹丢失写成重联率。
