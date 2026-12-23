---
id: kb_experiment_paradigm_interior_los_test_001
type: experiment_paradigm
title: "让同一磁结构转到不同盘位：检验径向代理的偏差"
source_type: literature
source_ref: "interior045 arXiv:1701.04836v1 摘要 doi:10.1007/s11207-017-1057-8; interior095 http://jsoc.stanford.edu/HMI/Magnetograms.html HMI Magnetograms; interior040 arXiv:1201.2451v4 摘要 doi:10.1088/0004-637X/765/2/98"
confidence: medium
status: canonical
valid_range: "有消歧置信度、局地矢量与投影几何的活动区；合成投影检验"
related_ids: ["kb_concept_interior_los_001", "kb_concept_interior_fluxbook_001", "kb_concept_interior_tongues_001"]
---

要分离视角与真实演化，先从近盘心高置信矢量快照构造一组固定结构，旋转观测方向合成 LOS，匹配空间响应后加入按盘位标定的噪声。将整区留出，不让相邻帧跨校准与验证集。

基线是直接 LOS 和径向假设 LOS/μ；对照为匹配 LOS 的势场恢复。以输入法向场为合成真值，分安静网络、PIL 邻域、半影比较通量相对偏差、错号面积和两条 PIL 间的双向距离。近零净通量时改报有量纲差，避免比值发散。

再在实测过盘序列上复核东西不对称，遮掉低置信消歧。合成检验共用原矢量误差，实测还混入演化；若只在一侧或单一场型有效，不推广到全盘。
