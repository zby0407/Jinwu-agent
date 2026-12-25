---
id: kb_experiment_paradigm_instruments_hxi_weak_source_001
type: experiment_paradigm
title: HXI 成像实验：第二个弱足点能否在调制计数中独立找回
source_type: literature
source_ref: "instruments075 doi:10.1007/s11207-024-02392-x; instruments076 doi:10.1007/s11207-024-02366-z; instruments078 doi:10.3389/fspas.2024.1407955; instruments079 doi:10.48550/arXiv.2608.09646"
confidence: medium
status: canonical
valid_range: ASO-S/HXI 固定能段和积累窗；仅含可核指向和调制响应的曝光
related_ids: ["kb_data_source_instruments_hxi_detector_001", "kb_data_source_instruments_asos_archive_001"]
---

硬 X 射线图是由有限空间频率的调制量重建的，不是直接拍下的足点。仪器论文摘要给出 91 个调制量和 45 个可见度，后者不是第二组独立观测。SAS 论文摘要及 §2 指出栅对相对扭转、指向和平台漂移影响定位。2023-03-06 研究 §3.1 仅用初步标定的 G3–G10 做 20–40 keV CLEAN，不能套用所有栅组的最佳分辨率。

**要推翻的解释：** “第二峰只是单源经过有限采样、背景误差与重建先验产生的旁瓣”。HXI-DLA2 预印本 v5 §§4.2、5.1 的真实验证限一次耀斑，模拟投影与真实净计数的噪声条件不同。图更尖锐不是验证。

1. 用真实空窗本底、指向序列和已知调制响应生成单源、延展源和双源盲样，改变源距、强度比与指向漂移；按整个耀斑或模拟源族隔离调参与测试，不将同图扰动副本拆开。
2. 统一能段、曝光、有效栅组和本底，比较单源前向拟合、CLEAN 与候选重建。预留成对栅组做计数域检验，不能让算法先看到由这些栅组导出的可见度；若算法必须用全输入，改用独立模拟或重复曝光盲测，不宣称留栅验证。
3. 在固定单源假双峰率下报双源检出率、位置误差和留出计数偏差，分强度比与背景水平给区间。若第二峰随栅组或背景漂移，或相对单源不能改善独立计数残差，拒绝“已分辨”。即使双源成立，仍须另证它们是环足点而非多个辐射区。

核对位置：instruments075 摘要、§2 图1；instruments076 摘要及 §2；instruments078 §3.1；instruments079 预印本 v5 §§3.3–3.5、4.2、5.1。
