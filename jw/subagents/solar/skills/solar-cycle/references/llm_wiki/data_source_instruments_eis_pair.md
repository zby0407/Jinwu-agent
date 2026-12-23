---
id: kb_data_source_instruments_eis_pair_001
type: data_source
title: Hinode/EIS 的 Level 1 HDF5 双文件与默认响应
source_type: dataset_doc
source_ref: "instruments108 https://eispac.readthedocs.io/en/stable/guide/05-prep.html https://eispac.readthedocs.io/en/stable/guide/03-read.html 05-prep: Prepping、Internal Structure；03-read: Reading Data、EISCube; instruments122（限摘要） doi:10.3847/1538-4365/ad981f 作者稿 v2 摘要，2007–2022; instruments123（限摘要） doi:10.1088/0067-0049/213/1/11 作者稿摘要，全日面拼图与离边观测"
confidence: medium
status: canonical
valid_range: NRL/EISPAC 文档所述 HDF5 转换链，不泛指所有 SolarSoft FITS 或用户自制文件
related_ids: ["kb_concept_instruments_eis_drift_001", "kb_concept_instruments_eis_scale_001", "kb_concept_instruments_eis_slit_001"]
---

以指南的 eis_20190404_131513.data.h5 为例，另取同名 .head.h5 并分别固定校验值。前者按窗保存校正后的光子事件计数，后者含指向、时间、波长和响应。按 wininfo 核查范围；read_cube 请求 195.119 是找包含该波长的窗，不是返回单谱线强度。Python 立方体三轴为沿缝、扫描步、色散，不能把步号当等间距时间。

指南中的 apply_radcal=True 默认用头文件的飞前曲线，输出标示为 erg cm⁻² s⁻¹ sr⁻¹；False 返回计数。做跨年线强研究先核实实际软件版本和曲线，再从计数走一条明确的时变定标路径；读到物理单位并不能证明已用在轨修订。

另一个不明显的差异：该链在 eis_prep 时保留负值、不填暖像素，但写 HDF5 前读窗时执行 refill。核对实际文件有无插补掩膜；研究窄翼或极弱线而不能辨认插补时，退回可追踪的 FITS 重处理，不能把负背景删掉或将插值点作独立光子。
