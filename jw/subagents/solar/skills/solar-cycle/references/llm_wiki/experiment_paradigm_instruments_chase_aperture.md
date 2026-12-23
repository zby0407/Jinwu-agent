---
id: kb_experiment_paradigm_instruments_chase_aperture_001
type: experiment_paradigm
title: 羲和 Hα 积分实验：扩大孔径后红移消失，究竟丢了什么
source_type: literature
source_ref: "instruments062 https://ssdc.nju.edu.cn/NdchaseSatellite; instruments068 doi:10.1007/s11207-026-02789-w; instruments069 doi:10.1007/s11207-024-02313-y; instruments071 doi:10.3847/1538-4357/ad3446"
confidence: medium
status: canonical
valid_range: RSM 有完整事件前背景和多次扫描的耀斑；回顾设计，未复现
related_ids: ["kb_data_source_instruments_chase_raster_001", "kb_concept_instruments_chase_line_shift_001", "kb_mechanism_instruments_chase_filament_001"]
---

**待检验。** 把空间分辨光谱积成一个像元，红翼分量可能只是不再可检出，也可能因孔径纳入反号流动而真正改变。X1.0 个例研究 §§2.2、3.1–3.5 报告扩大目标区时红移速度相对稳定、检出性下降，时间平均还削弱了等效宽度；C2.3 事件图 4 则提示两个亮核能给出相反符号。两者不能推出通用孔径上限。

1. 按完整耀斑及活动区分开发现集与留出集。先定背景时段、最小覆盖、谱窗和拟合失败准则；由独立时段定义核心区，逐圈扩大到实际可用视场，记录同步其他活动。空间平均谱先减去同孔径事件前谱，再按该背景归一化，不平均各像元的速度。
2. 以“核心信号加等面积静区谱”为纯稀释基线，对照真实外围和含反号分量的合成外围。对每组重复单扫描与多扫描合并，按扫描行时刻另做一次时间匹配；窗口缺失、零点不稳分别记未知。用静区空窗固定误报容限，盲注已知位移检验检出下限。
3. 按事件报红翼检出率、检出后的位移偏差及等效宽度衰减，未检出不记零速。若真外围相对静区基线在充足信噪下仍反号，反驳纯稀释；若注入信号也无法恢复，不能区分两说。按事件重抽区间，不把嵌套孔径当独立样本。

小区对比谱模拟的是选区积分，未覆盖盘外贡献时不能冒充全日面或恒星绝对辐照度。

核对位置：instruments062 RSM 模式参数表；instruments068 作者稿 §3.3；instruments069 §3.3 图4；instruments071 §2.2、§§3.1–3.5。
