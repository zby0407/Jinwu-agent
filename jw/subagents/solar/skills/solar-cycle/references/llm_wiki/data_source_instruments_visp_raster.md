---
id: kb_data_source_instruments_visp_raster_001
type: data_source
title: ViSP 三个谱窗同时记录，为什么还要逐缝核对时间和坐标？
source_type: dataset_doc
source_ref: "instruments020（限摘要） doi:10.1007/s11207-022-01954-1; instruments027 https://docs.dkist.nso.edu/projects/data-products/en/stable/level_one.html; instruments031 https://nso.atlassian.net/wiki/spaces/DDCHD/pages/3481272321/ViSP+Data+Set+Caveats"
confidence: medium
status: canonical
valid_range: DKIST ViSP 扫描与重处理资料；依据台站截至查阅时的专项警告逐版核对
related_ids: ["kb_experiment_paradigm_instruments_nvst_raster_motion_001", "kb_data_source_instruments_dkist_dataset_001", "kb_experiment_paradigm_instruments_dkist_polcal_001", "kb_concept_instruments_dlnirsp_ifu_001"]
---

ViSP 是双光束狭缝扫描光谱偏振仪，三臂可在设计范围内同时取不同谱窗（2022，仪器论文摘要）。同时性针对当前缝位，而非整幅栅扫。按《Level 1 Data》The FITS Files 先核时刻、缝位、Stokes 和相机，再关联不同数据集，不能把三个数组按下标直接叠加。

台站《ViSP Data Set Caveats》给出三道检查：

1. Spatial Registration：WCS 指向可能不可靠，大气色散未补偿。用相容的 VBI 背景或其它太阳图复核位置。早期 VSPWID 与 VSPSLTSS 单位有误，缝宽用角秒、步进量用毫米时必须经板尺度换算；2026 年 CDELT2 修正不代表绝对指向已修好。
2. Spectral Registration：BWPRO 与 GKYHRP 是同资料重处理的对照。全谱波长标定改进后，谱轴仍可能随扫描步位漂移；双束交叠边缘的 NaN 不作零强度。逐步追踪参考谱线与缝上标记，分别报告谱向、空间残差。
3. 文首 Science-use warning：列入 Na I D1 线芯畸变清单的光谱不可用于线芯强度、线深、D1/D2 芯比等定量比较；先比对清单，无法确认就暂缓，不能自行拟合补芯。

若视向速度梯度在参考线上同样随步进出现，先标系统误差。没有同步背景图时保留相对缝位，不能声称多臂间存在亚像素物理错层。
