---
id: kb_data_source_instruments_cryonirsp_corona_001
type: data_source
title: Cryo-NIRSP 的日冕磁图中哪些量是实测，哪些是推断？
source_type: dataset_doc
source_ref: "instruments022（限摘要） doi:10.1007/s11207-022-02098-y; instruments023 doi:10.1126/sciadv.adq1604; instruments028 https://dkist.data.nso.edu/datasetview/XDXOZY; instruments017 doi:10.1007/s41116-016-0005-2"
confidence: medium
status: canonical
valid_range: 2023-06-22 DKIST 离日面 Fe XIII 1074 nm 观测案例；不泛化为常规覆盖
related_ids: ["kb_data_source_instruments_dkist_dataset_001", "kb_concept_instruments_dlnirsp_ifu_001", "kb_experiment_paradigm_instruments_coronal_forward_test_001", "kb_hypothesis_template_instruments_inversion_degeneracy_001"]
---

Cryo-NIRSP 兼有狭缝光谱与背景成像，面向红外偏振（Fehlmann 等 2023，摘要）。档案中带同一仪器标签并不保证有日冕 Stokes V，例如 XDXOZY 的 Details 指向无偏振的 He I 1083 nm 成像。该 2025 年记录只是反例，不是下述论文的数据。

Schad 等（2024，Results：Zeeman-Induced Circular Polarization，开放稿 pp.3–4）在 2023-06-22 对东北日边外活动区取 Fe XIII 1074 nm 偏振谱。两次深曝光栅扫每幅历时约 88 分钟，每幅 46 个位置、每位置累计积分 81.2 秒。图1B 是线强，C 是反对称圆偏振轮廓的红翼峰幅，D 是对 V 作弱场拟合得到的视向磁图（G）；E、F 分别为日冕模型合成的振幅与按同法推断的场，并非另一台望远镜的验证。

光学薄路径上的不同发射区共同贡献，异号偏振可能抵消。反演依赖模型（2016 年偏振转移综述摘要），弱 V 不能唯一推出局部弱场，合成与实测相似也不唯一确定三维磁场。取数须核对目标谱线、V 符号、线外背景、积分时窗与空间掩膜；无信号区域给噪声限，不强制置零。先比较两次栅扫的重叠处及逐缝背景变化，再判断是否可近似静态。
