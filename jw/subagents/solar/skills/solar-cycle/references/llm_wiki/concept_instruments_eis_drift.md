---
id: kb_concept_instruments_eis_drift_001
type: concept
title: Hinode/EIS 轨道热漂移、狭缝倾斜与绝对速度
source_type: literature
source_ref: "instruments153（限摘要） doi:10.1007/s11207-010-9603-7 摘要，轨道漂移经验模型; instruments108 https://eispac.readthedocs.io/en/stable/guide/05-prep.html https://eispac.readthedocs.io/en/stable/guide/03-read.html 05-prep: Prepping、Internal Structure；03-read: Reading Data、EISCube; instruments121（限摘要） doi:10.1088/0004-637X/744/1/14 摘要，扇环速度与仪器效应"
confidence: medium
status: canonical
valid_range: EIS 狭缝观测，需逐位置波长和参考区；非固定精度保证
related_ids: ["kb_data_source_instruments_eis_pair_001", "kb_experiment_paradigm_instruments_eis_blend_001", "kb_concept_instruments_iris_zero_001", "kb_concept_diagnostics_lines_slit_psf_001", "kb_mechanism_methods_scan_001"]
---

EIS 光谱可随卫星轨道热环境整体漂移；狭缝相对 CCD 的倾斜又使同一线在不同空间行有不同仪器位置。Kamio 等用仪器温度与航天器运动建模，其样本报告约 4.4 km/s 的均方根残差。它不是每个像元的光子误差，也不能当作所有年代的绝对速度精度。

EISPAC 头中的 win## 是原波长，wave_corr_t、wave_corr_tilt 及合并的 wave_corr 记录修正。先确定拟合用原波长还是 EISCube 校正后的逐像元波长；对已校正结果再减一次轨道曲线会引入假周期。另选稳定区域定义相对零点，按沿缝坐标和时间检查残差，不能让整段真实流被整缝均值减掉。

扇环研究还指出疑似畸变 PSF 的速度影响。比较强度梯度两侧与弱梯度区；若红蓝对随梯度翻转而换线不保持，优先给仪器项上限而非宣称双向流。
