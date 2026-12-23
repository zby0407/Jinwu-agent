---
id: kb_data_source_diagnostics_lines_eis_cube_001
type: data_source
title: Hinode/EIS 一级光谱立方体：逐像素波长与辐射定标分开处理
source_type: dataset_doc
source_ref: "diagnostics320 https://eispac.readthedocs.io/en/latest/guide/03-read.html Reading Data into Python, read_cube, EISCube.wavelength, crop; diagnostics304 doi:10.1007/s11207-010-9603-7 Kamio et al., §§2–4, Appendix A; diagnostics308 doi:10.1088/0004-637X/763/2/106 Hahn & Savin, §§2.2–2.4 eqs. (1)–(3), §§3.2–3.3, 4; diagnostics315 doi:10.3847/1538-4365/ad981f Del Zanna et al., §§2.2–2.4, 4.7–4.9, 5, Appendix Fig. 17"
confidence: medium
status: canonical
valid_range: EISPAC 文档所示 Level 1 HDF5 配对文件和狭缝扫描；其他版本须核对默认校正
related_ids: ["kb_data_source_diagnostics_lines_eis_calibration_001", "kb_concept_diagnostics_lines_doppler_anchor_001", "kb_concept_diagnostics_lines_slit_psf_001", "kb_concept_diagnostics_lines_width_budget_001", "kb_data_source_diagnostics_dem_eis_001"]
---

可从 EISPAC 示例 eis_20190404_131513.data.h5 与同根 head.h5 开始。用 read_cube 指定 195.119 Å 是选中包含该波长的窗口，不是提取纯 Fe XII 单线。读取狭缝像素、扫描步、色散轴顺序的强度及误差，按曝光时间和指向配回每一步；整幅扫描并非同一时刻。坏像元、缺步、覆盖不足与拟合失败分别留掩码，不补成零流速。

拟合用立方体的 .wavelength 三维数组，其中包含缝倾斜和轨道漂移校正。按世界坐标裁谱使用的轴不一定是这组校正值。先核对谱窗两翼和逐点波长，再用有约束的双线模型检查 Fe XII 自混合。弱邻线随位置改变强度，会拖动单峰中心并抬高单峰宽度；应并列检查约束拟合后的红翼残差及可用像元比例。Kamio 等的历史漂移模型在该线报告约 4.4 km/s 的均方根残差，不是每次曝光的绝对速度精度。

另存软件版本和 apply_radcal 选项。文档所述默认使用头文件内的飞前响应，强度单位为 erg cm⁻² s⁻¹ sr⁻¹；关闭时返回光子计数。换在轨曲线时从计数重算强度和误差，不在已校正量上重复乘响应。波长校正合格不意味着跨波段强度可比。
