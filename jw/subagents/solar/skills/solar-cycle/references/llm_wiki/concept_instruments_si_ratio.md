---
id: kb_concept_instruments_si_ratio_001
type: concept
title: IRIS Si IV 双线比接近 2，能排除光厚效应吗？
source_type: literature
source_ref: "instruments134（限摘要） doi:10.3847/1538-4357/ac497e 摘要，两例耀斑; instruments135（限摘要） doi:10.1088/0004-637X/811/1/48 摘要，新浮现活动区; instruments106 https://iris.lmsal.com/itn26/iris_level2.html https://iris.lmsal.com/itn26/calibration.html §3.1 HDU 与缺帧；§§5.1–5.4 波长、辐射及配准"
confidence: medium
status: canonical
valid_range: 同时覆盖 1394 和 1403 Å 的未饱和光谱，区分事件内与多年比较
related_ids: ["kb_data_source_instruments_iris_radiance_001", "kb_concept_instruments_ion_density_001", "kb_concept_diagnostics_lines_si_opacity_001"]
---

不能只看积分。1394/1403 的光薄参照约为 2；两例耀斑研究中，环上积分可接近 2，线心与翼的逐点比却明显不同。另有新浮现活动区的自吸收实例。这支持检查光学厚度，不意味着所有中央凹陷都由自吸收引起。

实际重做时用逐曝光时间与同版响应定标，拟合局部背景；将两条线变换到各自静止波长对应的同一速度网格，统一分辨率并标出混线与弱分母。并列报告同速窗积分之比、逐速度比和两条原轮廓；积分之比不是逐点比的算术平均。改变背景和零点重算，检查异常是否同时受饱和裁切或未分解多分量控制。

ITN26 §5.2 还特别警告跨任务寿命的相对透过率精度：1388–1408 Å 区间使用不随波长变的修正来缓解旧版比值漂移。一个事件内的谱形异常不能据此升级为多年光厚演化；只有积分比而无轮廓时保留两种解释。
