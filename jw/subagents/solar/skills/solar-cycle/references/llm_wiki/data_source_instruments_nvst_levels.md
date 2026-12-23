---
id: kb_data_source_instruments_nvst_levels_001
type: data_source
title: NVST 的 Level 1.5 是单次曝光、选帧还是重建图？
source_type: dataset_doc
source_ref: "instruments026 doi:10.12149/100042; instruments008 doi:10.1007/s11431-019-1463-6; instruments009 doi:10.1088/1674-4527/ac69b9"
confidence: medium
status: canonical
valid_range: 抚仙湖 NVST 历史多通道成像产品及 NADC r100042；分级不外推到光谱仪
related_ids: ["kb_experiment_paradigm_instruments_nvst_wing_alignment_001", "kb_data_source_instruments_nvst_spectra_001", "kb_experiment_paradigm_instruments_speckle_validation_001", "kb_data_source_instruments_vbi_bursts_001"]
---

NADC 的 r100042（2016 年发布，VO 标识 ivo://China-VO/data/NVST/LV1.5）指向处理后的 Level 1.5 集合。目录列出 FITS、CSV、PNG，并不说明每个文件都是科学强度阵列。取样前先核对通道、目标视场、曝光和处理记录，快视图只用来提名时段。

NVST 综述（2020，开放稿 §1.1、§2）区分原始 Level 0、选优与暗平场处理的 Level 1，以及斑点掩模重建的 Level 1.5。其示例需百余短曝光合成一幅；Hα 与 TiO 序列的输出间隔约 12 秒、30 秒，不是单帧曝光时间。文中列五个设计通道，但当时所述使用通道为 Hα、TiO 与 G 带；2022 年翼部配准论文 §2 的设备清单也不意味着某次五路齐备。

建立“观测段—通道—曝光组—输出图”对应表，附原生像素角尺度、波长偏移、强度单位、有效覆盖和时间跨度。以综述图1所述 2017-09-05 NOAA 12673 为例，可先查 TiO 与 Hα 的共同窗口再比形态，不把温敏亮点解释成测得的场强。缺少组内时间时不给秒级相位差；比较两级产品时按共同曝光组计一次，不能当成独立复测。
