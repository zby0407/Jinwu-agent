---
id: kb_concept_instruments_hpc_geometry_001
type: concept
title: 多视点日面配准：盘外结构的视差与深度假设
source_type: literature
source_ref: "instruments141 doi:10.1051/0004-6361:20054262 摘要与正文§1、§1.1.2; instruments115 https://docs.sunpy.org/en/stable/api/sunpy.coordinates.Helioprojective.html 8.0.2 坐标类说明和 make_3d 默认假设；2026-12-23 查阅; instruments145 doi:10.3847/1538-4365/aca539 作者稿摘要、§I 结果概述、§II 开头; instruments085 doi:10.3847/1538-4357/ae8d14 ApJ 1007, 149 (2026)；定位依作者稿 v1，§3 图7–8 及其重建条件（开放稿 arXiv:2607.15759v1）"
confidence: medium
status: canonical
valid_range: 不同观测时刻或视点的日面图与盘外结构；SunPy Helioprojective 约定
related_ids: ["kb_concept_instruments_slit_clock_001", "kb_experiment_paradigm_instruments_eis_register_001", "kb_experiment_paradigm_instruments_sp_joint_001", "kb_data_source_instruments_lst_sci_001", "kb_data_source_methods_geometry_001"]
---

比较两台望远镜观测的日冕环顶位置，先核实视点、时刻与响应通带是否相同，不能先验归因为视差。以观测者为原点的日面投影角 Tx、Ty 标出一条视线，不给出沿视线的距离。Tx 向太阳西缘为正，不能用“显示器右边”替代坐标约定。日面经纬度还依赖时刻、观测者位置和目标深度。相同角坐标的光球斑点与高环不一定在同一柱内。

核对 FITS 的坐标类型、单位、参考像元及其世界值、变换矩阵和太阳朝向。先以中心和边缘几个已知点验证像素到世界坐标再返回的误差，随后用独立地标核实真实指向；往返自洽只排除了实现错误，不能校准写错的头。历史 SOT-SP 与 HMI 的研究正发现过尺度和绝对指向偏差。

SunPy 的 make_3d 在缺距离时默认用日表面交点，日缘外通常无解。另设球幕或假定环高能得到坐标，但属于模型。两视点下把光球地标对齐后，高处结构仍会因视差错开。将一侧视线上的候选位置投到另一侧图上，比较不同深度对应的轨迹与可识别斑结；若有多个相似交点，不给唯一连接。相隔较久还须区分自转与自身演化。2024-10-08 暗条的多视点研究在后段只有 SCIUV 时固定了部分几何参数，不能把外推段当作仍有双视角的测量。
