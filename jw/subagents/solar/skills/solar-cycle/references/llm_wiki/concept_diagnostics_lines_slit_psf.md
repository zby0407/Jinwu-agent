---
id: kb_concept_diagnostics_lines_slit_psf_001
type: concept
title: 亮环两侧一红一蓝：狭缝点扩散与真实扭转的辨别
source_type: literature
source_ref: "diagnostics305 doi:10.1088/0004-637X/744/1/14 Young et al., §§2, 5–6, Fig. 3; diagnostics304 doi:10.1007/s11207-010-9603-7 Kamio et al., §§2–4, Appendix A; diagnostics320 https://eispac.readthedocs.io/en/latest/guide/03-read.html Reading Data into Python, read_cube, EISCube.wavelength, crop"
confidence: medium
status: canonical
valid_range: Hinode/EIS 强空间亮度梯度附近的速度图；点扩散函数形状为待检解释
related_ids: ["kb_data_source_diagnostics_lines_eis_cube_001", "kb_concept_diagnostics_lines_doppler_anchor_001", "kb_concept_diagnostics_lines_wings_001", "kb_experiment_paradigm_diagnostics_lines_wing_test_001", "kb_concept_instruments_eis_drift_001", "kb_mechanism_methods_scan_001"]
---

在活动区扇形环脚，先把沿缝亮度剖面和速度剖面画在同一像素轴上。Young 等在 Fe VIII 185.21 Å 的一次切片中找到两个亮度峰，红移极值却都偏到峰的南侧。若只看速度图，一对相反符号很像流体绕环轴旋转；换到不同位置的环脚，偏移仍偏爱相同的探测器方向，这给物理解释带来困难。

一种仪器解释是空间与色散方向耦合：若点扩散函数在波长与狭缝位置组成的平面上呈倾斜椭圆，亮源泄漏到两侧的光子分别偏向短波和长波，即使每处源线心相同也会得到速度偶极。改正缝倾斜或逐帧轨道漂移并不会自动消除这种局部混合。

建议在保持真实亮度梯度、设定零流的情况下卷积候选响应，与观测的符号、峰间距和强度梯度比较。再分别取亮峰像素、以峰为中心对称合谱、选取反向梯度切片。若信号只随探测器梯度翻转，不足以认定扭转；对称合谱也会抵消真实反向流，消失本身不能证明伪影。不同缝段的响应是否相同仍须实测。应同时保存场景方向和探测器方向，以便将两种预期放在同一坐标系里比较。
