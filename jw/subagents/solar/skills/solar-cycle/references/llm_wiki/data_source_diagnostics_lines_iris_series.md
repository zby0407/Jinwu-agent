---
id: kb_data_source_diagnostics_lines_iris_series_001
type: data_source
title: IRIS Level 2 光谱：自动曝光、缺帧和跨探测器波长参照
source_type: dataset_doc
source_ref: "diagnostics323 https://iris.lmsal.com/itn26/itn26.pdf Release 1.0, §§3.1, 5.1–5.2, 6.4; diagnostics316 doi:10.1007/s11207-018-1364-8 Wülser et al., §6, Figs. 17–19"
confidence: medium
status: canonical
valid_range: IRIS 光谱 FITS，按 2023 用户指南和 2018 校准论文解释；具体重处理批次另核
related_ids: ["kb_data_source_diagnostics_lines_rest_table_001", "kb_concept_diagnostics_lines_si_opacity_001", "kb_mechanism_diagnostics_lines_ion_memory_001", "kb_concept_diagnostics_lines_doppler_anchor_001", "kb_data_source_atmosphere_irisl2_001", "kb_data_source_instruments_iris_hdu_001", "kb_data_source_methods_iris_001"]
---

要判断 Si IV 峰值是否真的先于红移，必须恢复每次曝光的时刻。按谱窗读 IRIS Level 2 FITS 扩展，配合辅助表的 TIME 和扫描位置。远、近紫外实际曝光分别查 EXPTIMEF、EXPTIMEN；自动曝光开启时头部单一标称值可能不适用。数据是 DN，比较计数率先除以实际曝光秒数；求物理谱辐亮度还需时变响应及空间、光谱采样。

缺曝时辅助表多项会置零，TIME 甚至可保留计划时刻。不要仅凭时间戳断言有谱。指南以 Inf 标饱和；应连同缺帧、坏像素记录，峰顶截断时拒报精确质心与宽度，并检查丢失是否集中在最亮阶段。

Wülser 等描述的主方案跟踪狭缝平均的 Ni I 与 O I 线位，拟合轨道周期变化；长波远紫外探测器依赖与短波远紫外探测器的相对偏移。参考线过弱时可转入备用模型。若新生磁通区占据大段狭缝，参考线本身也会动。应分段重测安静像元的残差并核对数据重处理版本；若速度波动锁定轨道相位，不能先解释成太阳振荡。对同一位置的复扫，还应给出实际相邻曝光间隔，避免把随扫描位置变化的峰时当成向外传播的时延。
