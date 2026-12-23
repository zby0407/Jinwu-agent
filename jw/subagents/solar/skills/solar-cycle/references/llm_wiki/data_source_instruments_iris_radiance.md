---
id: kb_data_source_instruments_iris_radiance_001
type: data_source
title: IRIS 自动曝光下的 DN、计数率与谱辐亮度
source_type: dataset_doc
source_ref: "instruments106 https://iris.lmsal.com/itn26/iris_level2.html https://iris.lmsal.com/itn26/calibration.html §3.1 HDU 与缺帧；§§5.1–5.4 波长、辐射及配准; instruments132（限摘要） doi:10.1007/s11207-018-1364-8 摘要，仪器定标项目; instruments134（限摘要） doi:10.3847/1538-4357/ac497e 摘要，两例耀斑"
confidence: medium
status: canonical
valid_range: ITN26 §5.2–5.3，SG 光谱和 SJI 成像须分开；仅未饱和曝光
related_ids: ["kb_data_source_instruments_iris_hdu_001", "kb_concept_instruments_si_ratio_001"]
---

Level 2 已做若干探测器和几何校正，但数组的 DN 不是物理谱辐亮度。自动曝光控制 AEC 可在亮核出现时缩短曝光，若用单一头值作分母，恰会低估最亮阶段。

从辅助 HDU 头取 EXPTIMEF、EXPTIMEN、EXPTIME 所指的列，分别读 FUV、NUV、SJI 的实际曝光秒数，先剔除缺帧、零曝光和饱和。比较同一短序列可先转 DN/s；要给 SG 的每单位波长每单位立体角辐亮度，还要按观测日和指定版本取 iris_get_response 的光子转换、有效面积，计入光子能量、实用狭缝宽、沿缝合并后的角采样和谱像元宽度。SJI 的通带积分不能按窄谱元照搬。

留一组曝光切换前后稳定区域，看归一后是否仍同步跳变；再查 FUV 背景和响应版本。时间可变的透过率与局地弱线背景是两项系统误差；旧版无转换字段时应降为相对计数率。不能把 AEC 切换时的 DN 阶跃直接解释为冷却。
