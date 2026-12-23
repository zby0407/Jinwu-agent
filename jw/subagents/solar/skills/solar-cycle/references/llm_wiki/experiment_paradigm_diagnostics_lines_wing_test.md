---
id: kb_experiment_paradigm_diagnostics_lines_wing_test_001
type: experiment_paradigm
title: 慢波还是间歇上流：用背景变化检验周期性蓝翼增强
source_type: literature
source_ref: "diagnostics306 doi:10.1088/0004-637X/738/1/18 Tian et al., §2 eq. (1), Fig. 1, §§3–4, Fig. 12; diagnostics307 doi:10.1088/2041-8205/724/2/L194 Verwichte et al., §§2–4, especially §§3.1–3.2; diagnostics305 doi:10.1088/0004-637X/744/1/14 Young et al., §§2, 5–6, Fig. 3; diagnostics320 https://eispac.readthedocs.io/en/latest/guide/03-read.html Reading Data into Python, read_cube, EISCube.wavelength, crop"
confidence: medium
status: canonical
valid_range: 建议性辨别实验；有时间分辨率的冕环光谱配合同步成像，不以单幅扫描定相位
related_ids: ["kb_concept_diagnostics_lines_wings_001", "kb_concept_diagnostics_lines_slit_psf_001", "kb_concept_diagnostics_lines_doppler_anchor_001", "kb_data_source_diagnostics_lines_eis_cube_001"]
---

研究问题：离开强静态背景，速度振荡是否仍与传播亮纹相伴？Tian 等强调蓝翼次成分与传播扰动的联系；Verwichte 等的慢波模型也能产生不对称，且在没有静态背景时仍预期线心振荡。以下是检验设计，不是两文已完成的联合验证。

1. 样本取有连续定点光谱及同步成像的环脚到环身序列，同时纳入没有明显蓝翼的时段。用相邻无环区估背景，按活动区整组留出，训练组冻结空间配准、周期搜索窗、翼差定义和缺帧规则。
2. 基线为含漂移的单一稳态谱。另拟合慢波加静态背景、间歇蓝移流加静态背景两模型，各自合成谱并卷积同一响应。按实测曝光降采样，注入无流但有梯度的模拟亮斑作负对照。
3. 在留出区按背景占比分层，比较逐波长预测偏差、强度与质心的相位差、去背景后振荡振幅及红蓝翼差，按整条环重抽估区间。若偏好随背景估法翻转、负对照也出现同样信号，或两模型在误差内不可分，则不判别。成像条纹的平面传播速度也不能替代视向物质速度。
