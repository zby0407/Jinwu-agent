---
id: kb_data_source_diagnostics_dem_eis_001
type: data_source
title: EISPAC 线比输入：由高斯模板还原积分强度与协方差
source_type: dataset_doc
source_ref: "diagnostics208 https://eispac.readthedocs.io/en/stable/guide/05-prep.html Prepping the Data in IDL；Writing the HDF5 Files; diagnostics209 https://eispac.readthedocs.io/en/stable/guide/04-fitting.html Template Files 与 multigaussian Note，eis_20190404_131513 例; diagnostics223 doi:10.1051/0004-6361:200810143 Young 等 A&A 495，在线2008；摘要、§§5.1–2、Fig.23 讨论"
confidence: medium
status: canonical
valid_range: EISPAC 在线指南所述 Level-1 成对文件和拟合模板，实际掩膜随版本核实
related_ids: ["kb_concept_diagnostics_dem_iron_001", "kb_concept_diagnostics_dem_calibration_001", "kb_concept_diagnostics_dem_errors_001", "kb_data_source_diagnostics_lines_eis_cube_001"]
---

EISPAC 示例 eis_20190404_131513 的 .data.h5 存订正光子计数，.head.h5 含索引和校准信息。暗场订正后连续谱可为负，截零会抬高弱线；低计数要计读出噪声。写入 HDF5 前可已插补坏点，不能假设都带原始掩膜。

指南 multigaussian 模板每个分量按峰值 A、中心、标准差 σ 排列，再接背景多项式。若纵轴为每 Å 谱辐亮度、σ 也用 Å，去背景的完整高斯面积为 I=√(2π)Aσ；近似方差为 2π[σ²Var(A)+A²Var(σ)+2AσCov(A,σ)]。这是按模板的一阶传播，不保证软件已输出完整协方差。原始每像素计数须先核谱采样和响应，不能直接代入。

对 195.119 Å 比较一、双分量模板的红翼残差，按理论线对定义选择主线或面积和。若两分量强烈反相关，总面积可稳而单线不稳；可重抽原谱全窗重新拟合。谱窗截翼严重时，完整面积是模型外推。输出波长、区域、时刻、面积、误差和拟合状态，配准光栅倾斜造成的相对位移后才取比。
