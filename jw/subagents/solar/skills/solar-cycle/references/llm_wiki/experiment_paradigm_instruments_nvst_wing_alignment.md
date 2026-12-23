---
id: kb_experiment_paradigm_instruments_nvst_wing_alignment_001
type: experiment_paradigm
title: NVST Hα 红蓝翼差分中的偶极是速度结构还是错位？
source_type: literature
source_ref: "instruments009 doi:10.1088/1674-4527/ac69b9; instruments008 doi:10.1007/s11431-019-1463-6; instruments011 doi:10.1088/1674-4527/18/4/42"
confidence: medium
status: canonical
valid_range: NVST MHRIS 翼部成像序列，已知调谐位置、顺序、曝光与图像方向
related_ids: ["kb_data_source_instruments_nvst_levels_001", "kb_experiment_paradigm_instruments_nvst_raster_motion_001", "kb_mechanism_instruments_seeing_crosstalk_001"]
---

翼部强度差不是直接的多普勒速度。若两幅图仅横移少量像素，暗结构两侧就可能出现成对正负斑；而强行把异波长结构拉到重合也会消去真实差异。

NVST 综述 §1.1 将 Hα 列为可调谐窄带通道，而非一次取完整谱的相机。Cai 等（2022，摘要、§2）描述 WHD 离带影像的光流平移估计，示例是 2021-02-26 宁静区的线心和 ±0.4 Å。论文摘要称偏移小于 0.6 Å 时精度可达约 0.1 角秒，不是远翼、快速演化目标或每像素的误差保证。该问题与借 TiO 修正狭缝位置的扫描合成（2018，摘要）不同，后者不能提供异线位形态真值。

用同线位的相邻曝光组注入已知亚像素平移做正控，静止同帧副本作零对照。比较不修正、全局互相关、光流估平移；拟合区和检验特征分开，按整段留出宁静区与活动区。记录位移误差、可用交叠面积及红蓝差与强度梯度的相关性。再比反向调谐或近同时独立光谱；若差分随扫描顺序翻转或可被小幅平移重现，先判时空混叠。若只有顺序滤光图，保留差分代理，不给 km/s。
