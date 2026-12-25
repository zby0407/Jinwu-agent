---
id: kb_concept_diagnostics_image_beam_001
type: concept
title: 共同波束不等于共同空间频率覆盖
source_type: literature
source_ref: "diagnostics002 doi:10.1007/978-3-319-44431-4 第3版 ch.15 pp.767–786 摘要与章首; diagnostics007 https://casadocs.readthedocs.io/en/stable/api/tt/casatasks.analysis.imsmooth.html kernel、targetres、Gaussian kernel; diagnostics011 doi:10.1088/0004-637X/805/2/93 Wang 等 摘要 Level 0/1; diagnostics012 doi:10.1007/s11207-013-0299-3 Gary 等 摘要、Fig.1 流程"
confidence: medium
status: canonical
valid_range: 干涉阵射电谱立方，已知恢复束或可追溯加权和基线
related_ids: ["kb_concept_diagnostics_image_brightness_001", "kb_data_source_diagnostics_image_eovsa_001", "kb_experiment_paradigm_diagnostics_image_fold_001"]
---

干涉仪采样的是天线对相关量。在通常的远场、小视场与空间非相干近似下，可见度给天区亮度的傅里叶样本；同一物理基线按波长计的长度随频率而变。高频图既可能分开低频混在一起的两个足点，又可能漏掉光滑大源。“逐图取最大值”会把不同位置和不同尺度拼成假谱。

先按时间交集、相位参考、坐标和频窗配准；可重成图时限制到共同 uv 范围，核对方向覆盖、权重和最大可恢复尺度。再取包络各原束的目标高斯，CASA imsmooth 的 targetres=True 指目标分辨率，False 指附加卷积核；记录实际输出束，重采样到同一网格后才取孔径。平滑不能恢复缺失短基线，也不消除标定相关误差。

若只有成图，分别给原束与共同束结果，并用紧致加弥散双分量注入估计漏通量。谱折点只在换束后出现或位于覆盖突变处，应降级为仪器相关候选。
