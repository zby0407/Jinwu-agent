---
id: kb_experiment_paradigm_instruments_ha_transfer_001
type: experiment_paradigm
title: 用羲和 CHASE/HIS 合成 NVST 的 Hα 翼像（H-alpha wing images）：同名波长是否等价？
source_type: literature
source_ref: "instruments008 doi:10.1007/s11431-019-1463-6 开放稿 §§1.1、1.2、2，图1相关文字; instruments009 doi:10.1088/1674-4527/ac69b9 Abstract、§2（2021-02-26 例）; instruments062 https://ssdc.nju.edu.cn/NdchaseSatellite CHASE/HIS 科学数据处理流程、两种模式参数表、RSM 与 CIM 一级 FITS 说明；无署年，2026-12-23 核对; instruments067 doi:10.1007/s11433-022-1900-5 §§3.1–3.5 图3–6、§4 图7（开放稿 arXiv:2205.06075）; instruments105（限摘要） doi:10.1017/CBO9781316036570.015 第12章 pp.265–303 章摘要"
confidence: medium
status: canonical
valid_range: 有实测滤光器透射曲线、波长零点和交叠覆盖时；只检验共同可分辨的结构
related_ids: ["kb_data_source_instruments_chase_raster_001", "kb_experiment_paradigm_instruments_nvst_wing_alignment_001", "kb_data_source_instruments_nvst_levels_001", "kb_experiment_paradigm_instruments_psf_match_001"]
---

HIS 给有限谱分辨率的扫描光谱；NVST 的某个翼位是透射带内不同波长的加权像。即使两者都标 Hα −0.4 Å，线宽与不对称也能改变滤片平均值。地面翼像配准的宁静区实例不能证明跨平台响应一致；先查同日同区，不能将文献里不同日期的示例硬配。

选取地基实测透射曲线及漂移范围，统一参照波长。基线取 HIS 最近一个谱元；对照以目标透射率和谱元宽度加权求平均。先把 HIS 已有线展宽计入有效响应，若它比目标更宽，不从平滑谱强造高分辨率；改为双方都能达到的有效通带或仅报敏感性范围。通带超出谱窗时不截断后悄悄归一。

按各翼实际曝光组和 HIS 扫描位置取时间交集，统一空间响应，在开发日用安静区定相对亮度尺度。留出活动日按谱形分层，比较两种合成的翼强残差和红蓝差符号，扰动透射中心、相对时间与空间偏差。若平均后仍在陡峭线翼系统失配，先查滤片漂移；若偏差仅随速度结构移动，检查扫描混叠。此检验不把翼差定为绝对速度。
