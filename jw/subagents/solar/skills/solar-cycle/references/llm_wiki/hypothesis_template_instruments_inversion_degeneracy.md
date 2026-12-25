---
id: kb_hypothesis_template_instruments_inversion_degeneracy_001
type: hypothesis_template
title: 偏振谱幅变化能否唯一归因于磁场增强？（spectropolarimeter, field strength）
source_type: literature
source_ref: "instruments017 doi:10.1007/s41116-016-0005-2; instruments024（限摘要） doi:10.1017/CBO9780511536250; instruments020（限摘要） doi:10.1007/s11207-022-01954-1; instruments018 doi:10.1007/s11207-022-02101-6"
confidence: medium
status: canonical
valid_range: 具备可比较谱响应的地基光球吸收线；不把合成例的参数外推为观测误差
related_ids: ["kb_concept_instruments_stokes_budget_001", "kb_data_source_instruments_visp_raster_001", "kb_experiment_paradigm_instruments_dkist_polcal_001", "kb_experiment_paradigm_instruments_coronal_forward_test_001", "kb_concept_methods_weak_field_001"]
---

待检验假设：在相同物理区域、观测几何与仪器响应下，Stokes V 振幅增加主要由视向场增强造成。竞争解释包括温度改变导致吸收线形变化、速度或展宽变化、空间混合及残余串扰。先确认比较的是同一归一化定义和偏振参考系。

反例来自计算而非新的太阳实测。del Toro Iniesta 与 Ruiz Cobo（2016，§1 图1）用两种大气合成 Fe I 630.25 nm 的 V 轮廓：后一模型更热、场弱 270 G，同时具有更大宏观湍动速度，仍能给出外观近似的 V。这个差值不是反演误差条，也不证明所有谱线都无法约束磁场。弱场标定曲线在强场还可能饱和。

检验可利用 ViSP 多谱窗能力（仪器论文摘要），先确认同缝同刻确有独立谱线，并按 DKIST 系统标定文（2023，§1）核对响应。依《Introduction to Spectropolarimetry》第5章摘要所述取舍，固定光子预算，分别拟合只改磁场、只改热力学与展宽、联合变化三组模型；留出整条谱线及独立扫描，比较未拟合 I、Q、U、V 的加权残差和参数区间。若替代模型同样符合、改变合理谱响应后场增量翻号，或只有单翼样本，就撤回唯一归因，只报与数据相容的模型集合。
