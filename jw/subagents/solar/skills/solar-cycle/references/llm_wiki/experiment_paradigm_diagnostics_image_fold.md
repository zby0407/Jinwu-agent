---
id: kb_experiment_paradigm_diagnostics_image_fold_001
type: experiment_paradigm
title: 微波磁图盲测：区分视线简化和成像损失
source_type: literature
source_ref: "diagnostics011 doi:10.1088/0004-637X/805/2/93 Wang 等 摘要 Level 0/1; diagnostics012 doi:10.1007/s11207-013-0299-3 Gary 等 摘要、Fig.1 流程; diagnostics016 doi:10.1088/0004-637X/742/2/87 Kuznetsov 等 摘要; diagnostics017 doi:10.3847/1538-4357/ac29c0 摘要，numerically-defined array"
confidence: medium
status: canonical
valid_range: 合成活动区与耀斑环分轨测试，非实测磁图精度声明
related_ids: ["kb_concept_diagnostics_image_gs_001", "kb_mechanism_diagnostics_image_gyro_001", "kb_concept_diagnostics_image_beam_001"]
---

问题不是一张拟合图像是否平滑，而是仪器折叠后场强还可辨到什么程度。参照 Gary 等折叠前后对照与 Wang 等谐次错认，建议分别做热回旋共振和耀斑回旋同步盲测。

1. 用不同磁拓扑、视角、俯仰角分布和密度梯度合成立方体。先约定真值：热源为指定谐波形成层场强，耀斑为规定频窗发射贡献加权的场强，另记视线跨度；多层不可定义的像素单列。按整个磁结构划分开发和盲测集。
2. 对同一真值保存无仪器谱、仅平滑谱和按实际 uv、噪声与共模增益重成图的谱。热组比较固定谐次与双模选谐，耀斑组比较均匀各向同性基线与放开分布的模型；参数选择不看盲测场。
3. 分别报告场强对数误差、谐次混淆率、区间覆盖及拒答面积。无仪器即偏是模型失配；只在重成图后恶化则查采样。若靠大量弃点才改善或区间持续欠覆盖，不能称磁图恢复可靠。
