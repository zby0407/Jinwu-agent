---
id: kb_concept_instruments_dlnirsp_ifu_001
type: concept
title: DL-NIRSP 面光谱的同时视场到底有多大？
source_type: literature
source_ref: "instruments021（限摘要） doi:10.1007/s11207-022-02062-w; instruments032 https://nso.edu/telescopes/dkist/instruments/dl-nirsp/; instruments020（限摘要） doi:10.1007/s11207-022-01954-1; instruments027 https://docs.dkist.nso.edu/projects/data-products/en/stable/level_one.html"
confidence: medium
status: canonical
valid_range: DKIST DL-NIRSP 历史光纤与台站切片器配置；设计能力不等于当期可用模式
related_ids: ["kb_data_source_instruments_dkist_dataset_001", "kb_data_source_instruments_visp_raster_001", "kb_data_source_instruments_cryonirsp_corona_001"]
---

积分视场单元（IFU）把一小块二维日面重新排布送入光谱仪，该块内各位置的谱可同时记录。与 ViSP 一次取一条缝不同，DL-NIRSP 以小面元为单位；但多次偏振调制、相邻面元拼接和多轮扫描仍有时间顺序。

硬件说明不能混用。2022 年仪器论文摘要描述两套光纤 IFU 与扫场镜；NSO 页面 Description 则描述机械加工的图像切片器，三臂可同时取三个谱窗。Spatial Sampling and Field of View 将 2 × 2 角分的光学视场与实际单块区分，切片器高分辨示例为 1.68 × 1.80 角秒，中分辨为 4.31 × 4.62 角秒。扩大地图须移动物理视场。Important note 明示设计能力不等于当前开放模式，两个来源也不足以确定任一历史文件的硬件切换日期。

从标定版本和模式记录确认 IFU、尺度与重排表，再按《Level 1 Data》The Metadata File 所列 ASDF 信息重建每块时间和通道。用相邻重叠区检查同一谱线位置与连续谱拼缝，按采集顺序重画边界；若跳变固定在切片边缘或随拼接顺序移动，优先查几何与时间混叠。配置不明时保留单块分析，不从整幅拼图推导高速横向传播。
