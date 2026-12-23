---
id: kb_experiment_paradigm_methods_registration_001
type: experiment_paradigm
title: "亚像素配准验收：测出平移不等于测得磁足点偏离"
source_type: literature
source_ref: "methods313 https://scikit-image.org/docs/stable/auto%5Fexamples/registration/plot_register_translation.html 0.26.0 phase_cross_correlation example; methods137 arXiv:1501.05000v1 摘要; methods138 arXiv:2404.04401v1 摘要; methods311 https://docs.sunpy.org/en/stable/generated/api/sunpy.coordinates.frames.Helioprojective.html 8.0.2 Helioprojective frame / make_3d; methods316 https://iris.lmsal.com/itn32/introduction.html ITN32 §§1.2–1.3 Missions / co-aligned data cubes"
confidence: medium
status: canonical
valid_range: "局部近刚性平移；跨高度结构须另计投影和形变"
related_ids: ["kb_data_source_methods_geometry_001", "kb_data_source_methods_aia_prep_001", "kb_experiment_paradigm_methods_tracking_001", "kb_experiment_paradigm_instruments_psf_match_001"]
---

相位相关输出通常是施给移动图的校正量，不是目标的物理位移。scikit-image 例子按行、列给偏移和反向校正。上采样提高峰定位的数值粒度，不代表同等角秒精度。ALMA、IRIS 与 SDO 的 D06 配准案例中两种相似性指标中心接近，也不能排除共同参照偏差。

ITN32 §1.3 提醒其所述一代共配准立方的 AIA–IRIS 偏差可达 5 角秒，不能借用另一案例的精度。先将同波段图注入已知平移，裁去回绕边和坏点，检验符号及像素到角秒转换。实测比较 WCS 基线、全场平移与独立子块，用稳定纹理拟合，在留出地标上报二维残差和漂移。跨波段先匹配点扩展和曝光时段。

若子块残差呈旋转或径向趋势，扩展几何模型；若仅活动前沿反向移动，防止配准消去真实动力学。目标区偏移只有超过地标残差、形成高度和非同时性合成范围，才值得继续检验物理分离。
