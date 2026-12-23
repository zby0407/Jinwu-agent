---
id: kb_data_source_instruments_hxi_detector_001
type: data_source
title: HXI 硬 X 射线：能量标定后的计数为何仍不是光子谱
source_type: dataset_doc
source_ref: "instruments063 http://aso-s.pmo.ac.cn/sodc/dataArchive.jsp; instruments064 http://aso-s.pmo.ac.cn/asoswebsite/guide/FMG_Userguide_20230621.pdf; instruments075 doi:10.1007/s11207-024-02392-x; instruments077 doi:10.1007/s11207-025-02465-5; instruments078 doi:10.3389/fspas.2024.1407955"
confidence: medium
status: canonical
valid_range: ASO-S/HXI Level 1 Detector Data；2024-06 重制说明和 2025 响应研究
related_ids: ["kb_data_source_instruments_asos_archive_001", "kb_experiment_paradigm_instruments_hxi_weak_source_001", "kb_mechanism_diagnostics_image_electrons_001"]
---

用硬 X 射线成像仪（Hard X-ray Imager，HXI）研究耀斑谱形，先确认取的是哪类探测器。仪器论文 §2 图 1 区分 91 路调制探测、D92–D94 总通量监测与 D95–D99 本底监测。文中的在轨能域约 10–300 keV，不是每一事件都可完整拟合的范围；总通量谱也不能直接定位到单个足点。

**两个独立版本问题。** SODC 的 2024-06-12 发布说明称对 2023-04-01 起观测重制，改善约 25 keV 以下的非线性能标，列出的生产软件 code_ver 为 1.7。查一级文件名、头及生产状态，不把它写成永远最新版。2025 年响应研究摘要指出 D94 薄铝窗的响应矩阵仍需修订。脉冲分配到能道，和入射光子在各能道产生多少计数，是两步；不能从 code_ver 推定装入哪份矩阵。

**最小复核。** 保留各探测器计数、有效曝光、能道边界、响应标识与坏时段。先检查本底监测和前后空窗，按实际活时间算计数率；以候选光子谱经各自响应折算预期计数，连同本底与观测比较，检查堆积和高率异常。Q1 只选时间窗。2023-03-06 个例 §2 表 1 的 HXI 在约 02:32 UT 后受辐射带污染，不能把不可用段解释为耀斑结束。

单独去除 D94、提高拟合低端并替换背景窗。谱折点若只在某一响应或高率时段存在，优先归为标定敏感；缺矩阵或有效曝光不报绝对光子谱，更不反演唯一电子分布。

核对位置：instruments063 HXI 提示和 2024-06-12 说明；instruments064 §6(3)；instruments075 §2 图1；instruments077 摘要及 §2；instruments078 §2 表1。
