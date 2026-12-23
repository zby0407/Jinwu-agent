---
id: kb_concept_diagnostics_lines_wings_001
type: concept
title: 红蓝翼不对称与高速次成分：为什么翼差极值不等于流速
source_type: literature
source_ref: "diagnostics306 doi:10.1088/0004-637X/738/1/18 Tian et al., §2 eq. (1), Fig. 1, §§3–4, Fig. 12; diagnostics307 doi:10.1088/2041-8205/724/2/L194 Verwichte et al., §§2–4, especially §§3.1–3.2; diagnostics308 doi:10.1088/0004-637X/763/2/106 Hahn & Savin, §§2.2–2.4 eqs. (1)–(3), §§3.2–3.3, 4"
confidence: medium
status: canonical
valid_range: 完整覆盖两翼且可估背景的日冕发射线；红翼减蓝翼的符号约定
related_ids: ["kb_experiment_paradigm_diagnostics_lines_wing_test_001", "kb_concept_diagnostics_lines_slit_psf_001", "kb_concept_diagnostics_lines_width_budget_001", "kb_concept_diagnostics_lines_doppler_anchor_001"]
---

把谱线放到以所选线心为零的速度轴上。在正负相同偏移处各取等宽区间，扣背景后以红翼积分减去蓝翼积分，负值表示蓝翼过量。保存中心定义、积分宽度、归一化和有效谱窗。插值能让两边取样更对称，却不会提高仪器分辨率；一翼被裁掉时该偏移量不可用。

Tian 等对合成双高斯比较两种处理：用单高斯中心和拟合峰值，或用实际谱峰位置和峰值。弱蓝成分也会把单高斯中心拖向蓝端，抵消一部分翼差。换成峰位在部分算例中更接近输入；但当次成分很宽且靠近主成分时，两种方法都可能把小速度误判成大速度。翼差极值不能直接用来计算物质通量。

活动区边界的翼差与成像中传播扰动共址，支持两者有关，却不确定传播的是物质还是相位。Verwichte 等给出慢波叠加背景的反例。先在原采样上注入已知次成分估计偏差，并对照同区较孤立的线；只有在换线心、变背景和排混线后仍能找回的速度范围，才适合报告候选次成分。换用相反的蓝减红约定时，务必同时翻转统计量的符号。
