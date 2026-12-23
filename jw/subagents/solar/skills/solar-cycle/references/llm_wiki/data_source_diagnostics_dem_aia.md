---
id: kb_data_source_diagnostics_dem_aia_001
type: data_source
title: AIA 计数率进入 DEM 前的退化表与响应核核对
source_type: dataset_doc
source_ref: "diagnostics207 https://aiapy.readthedocs.io/en/stable/generated/gallery/instrument_degradation.html 0.12.1，degradation、get_correction_table; diagnostics218 doi:10.1007/s11207-013-0452-z Boerner 等 在线年；摘要、§2 式(3) EVE V2; diagnostics211 doi:10.1088/0004-637X/807/2/143 Cheung 等 §II.1–2 式(1)–(2)、摘要"
confidence: medium
status: canonical
valid_range: AIA 日冕 EUV 通道；aiapy 0.12.1 文档和历史 EVE V2 交叉定标
related_ids: ["kb_concept_diagnostics_dem_kernel_001", "kb_concept_diagnostics_dem_resolve_001", "kb_concept_solar_atmosphere_sdo_channels_001"]
---

为每通道保存原始帧标识、实际时间与曝光、质量位、处理级别、配准、像素尺度和退化处理历史；按共同空间分辨率和时间容差取样，剔除饱和、溢出与无曝光像元。若源在通道轮换期间快速变化，单时刻 DEM 可能根本不存在，不能以增加温度峰补救。

aiapy 示例允许从本地文件、指定 SSW 版本或 JSOC 取得退化表，默认查询会变。留存表和调用参数，核验输入是否已归一。两条一致路线是把观测订到参考响应后用参考核，或保留当时计数率配当日有效响应；同一退化不能在两端各补一次。

Boerner 等用 EVE V2 谱和 AIA 波长响应做光度核对，同时发现当时 94 Å 合成谱缺线。缺线是谱模型问题，不是统一的时间退化因子。查现有核已含哪些经验修正；若更换版本才产生高温尾，发布版本敏感区间而非宣称新热源。
