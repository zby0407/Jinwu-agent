---
id: kb_experiment_paradigm_instruments_coronal_forward_test_001
type: experiment_paradigm
title: 日冕模型能解释 Fe XIII 偏振，还是只拟合了发射亮度？
source_type: literature
source_ref: "instruments023 doi:10.1126/sciadv.adq1604; instruments022（限摘要） doi:10.1007/s11207-022-02098-y; instruments017 doi:10.1007/s41116-016-0005-2"
confidence: medium
status: canonical
valid_range: 有原始谱或标定 Stokes 谱、观测几何与合成能力的离日面测试方案；未执行
related_ids: ["kb_data_source_instruments_cryonirsp_corona_001", "kb_hypothesis_template_instruments_inversion_degeneracy_001", "kb_experiment_paradigm_instruments_dkist_polcal_001"]
---

检验量选有符号的圆偏振谱，而不是先把实测 V 和模型都压成一张磁图。Schad 等（2024，图1B–F）同时给出 Fe XIII 强度、圆偏振幅度、弱场磁图以及 AWSoM 合成对照。图中的拟合场与对应 V 共用信息，不能相互充当独立真值。反演综述（2016，摘要）给出正演与逆推的区分。

1. 按 Cryo-NIRSP 狭缝模式（2023，仪器论文摘要）重建逐步时间和指向。将模型发射及偏振沿相同视线积分，卷积到实测空间与谱响应，模拟背景与噪声，并沿真实步位采样。预留独立观测日或另一活动区；只有同日两扫时，一扫约束背景、另一扫查重复性，不宣称外推。
2. 比较原模型、相同发射分布但去掉磁致 V 的零基线，以及反转视向场符号的辨向对照。先按强度和线宽分层，在预先固定的有效区域报整条 V 谱的噪声加权残差、可辨符号覆盖率与符号符合率，另报线外残差。空间块重抽，低信噪区保留上限。
3. 改变背景扣除、配准与视线发射权重，检查排序是否稳定。若在相近强度下无法胜过零基线、符号反转后仍同样符合，或差异仅来自背景，则不支持模型的有向磁场解释。即使通过，也只约束这些视线上的发射加权信号。
