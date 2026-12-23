---
id: kb_experiment_paradigm_instruments_aia_eve_001
type: experiment_paradigm
title: AIA 全日面计数和 EVE 等效通带的独立性检验
source_type: literature
source_ref: "instruments112 https://lasp.colorado.edu/eve/data_access/eve_data/products/level2/EVE_L2_V8_README.pdf 2024-06-13 pp.3–7、表1–4及11–12、SpectrumUnits; instruments113 https://lasp.colorado.edu/eve/data_access/evewebdata/products/level2/2014/146/ https://lasp.colorado.edu/eve/data_access/evewebdata/products/level2/2014/147/ 2014146 00、22、23 和 2014147 00 UT，LinesMeta、LinesData、BandsMeta; instruments116 doi:10.1007/s11207-013-0452-z 作者稿§2及§2.1、摘要; instruments140（限摘要） doi:10.1007/s11207-010-9520-9 摘要，SURF III 与 2008 探空火箭"
confidence: medium
status: canonical
valid_range: 限 EVE 实测覆盖目标响应的时段；示例 2014 年积日 146–147 V008 R01
related_ids: ["kb_experiment_paradigm_instruments_eve_gap_001", "kb_concept_instruments_response_001", "kb_concept_instruments_eis_scale_001"]
---

EVE 的 BandsMeta 里写 AIA_A171，并不是保存了一份 AIA 图。该带由 MEGS 光谱模拟，表4 给出的范围为 15.205–18.965 nm，单位为每 AIA 像素每秒计数。实读 EVL_L2_2014146_23_008_01.fit.gz，Fe IX 17.1073 nm 变成 −1 的 145 个采样对应 AIA_A171 为 0；次日首小时也是整段这种组合。这两个字段共同依赖失效的光谱，不能拿其中一个给另一个作独立确认。

真正的比较用同期 AIA 原图和 EVE 光谱。先在有完整覆盖的日期固定光谱响应，记录有效面积版本、增益、光谱单位及 1 AU 归一；在真实图上按相同视场积分并明确换成平均像素计数率所用的盘面积、离边辐射及缺像素处理。拟合与验证分开日期，饱和、调姿及缺波段时不作零值。

对照飞前与时变响应下按日期、波段的相对差和残差趋势。若差异只在某版或积分边界出现，不能归为太阳变暗。Boerner 等早期比较使用 EVE V2；其 304 退化量不应再乘到 V8。若响应已用同一 EVE 样本调过，只能称闭合检查。
