---
id: kb_data_source_instruments_dkist_dataset_001
type: data_source
title: DKIST 数据集、产品和曝光怎样去重并重建坐标？
source_type: dataset_doc
source_ref: "instruments027 https://docs.dkist.nso.edu/projects/data-products/en/stable/level_one.html; instruments028 https://dkist.data.nso.edu/datasetview/XDXOZY; instruments022（限摘要） doi:10.1007/s11207-022-02098-y"
confidence: medium
status: canonical
valid_range: DKIST Data Center Level 1 科学数据与产品历史；按具体版本和仪器模式解释
related_ids: ["kb_data_source_instruments_vbi_bursts_001", "kb_data_source_instruments_visp_raster_001", "kb_concept_instruments_dlnirsp_ifu_001", "kb_data_source_instruments_cryonirsp_corona_001"]
---

检索单位不是一次完整联合观测。DKIST《Level 1 Data》的 A Level 1 “Dataset” 按单相机、单仪器、单通带和连续时段组织。The FITS Files 说明单个已标定曝光可能由多次原始曝光形成；ViSP 或 Cryo-NIRSP 的单文件可仅代表一个缝位的一项 Stokes 数据，不能用文件总数当独立时刻数。

档案例：Cryo-NIRSP 具有狭缝光谱与背景成像两路（2023，仪器论文摘要）。台站目录 XDXOZY 的计划描述提及 Fe XIII 1074/1079 nm，但 Details 标明 He I 1083.0 nm、3360 帧、无偏振记录，校准流程为 l0_to_l1_cryonirsp_ci 2.0.0。Product L1-OEOYK History 中 GWHQRP、NVQRBO 和 XDXOZY 同属 2025-03-22 21:32 UTC 开始的一次执行；查阅时分别标为移除、弃用和有效，最后一版建于 2026-07-21。不能把三个版本计成三次观测，或凭计划摘要索取 Fe XIII 的 V。

重放时锁定产品和数据集 ID、执行与创建时间、校准版本，按 ASDF 的文件次序、数组形状、HDU 与 gWCS 重组，抽查首末文件的时间、单位和坐标（The Metadata File）。质检报告和快视片辅助定位；缺失分量不补零。若坐标与独立背景图不合，先回查仪器专项勘误，不把成功拼数组当作配准成功。
