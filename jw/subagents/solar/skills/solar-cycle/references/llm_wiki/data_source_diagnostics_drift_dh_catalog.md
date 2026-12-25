---
id: kb_data_source_diagnostics_drift_dh_catalog_001
type: data_source
title: 十米至百米波 II 类目录怎样回到动态谱
source_type: dataset_doc
source_ref: "diagnostics119 doi:10.48322/ys2k-6162 SPASE DS/PT1M，Description、WI_H1_WAV、Parameter #1–2; diagnostics120 https://spdf.gsfc.nasa.gov/pub/data/wind/waves/wav_h1/1997/wi_h1_wav_19970401_v01.cdf Epoch、Frequency_RAD2、E_VOLTAGE_RAD2 及 VAR_NOTES、VALIDMIN、FILLVAL; diagnostics121 https://cdaw.gsfc.nasa.gov/CME_list/radio/waves_type2.html 表头 NOTE 及 1996/05/15、1997/04/01 两行; diagnostics122 https://cdaw.gsfc.nasa.gov/CME_list/radio/waves_type2_description.htm Explanation of catalog entries 第1–6、10–14列及注[1]、[5]–[7]"
confidence: medium
status: canonical
valid_range: CDAW 的 Wind 与 STEREO/WAVES DH II 类表；只作事件窗和关联线索
related_ids: ["kb_concept_diagnostics_drift_lanes_001", "kb_concept_diagnostics_drift_speed_001", "kb_mechanism_diagnostics_drift_bump_001", "kb_data_source_diagnostics_drift_wind_001"]
---

CDAW 目录列出 Wind 所见起始频率在 1 MHz 或以上的十米至百米波段（DH）II 类暴。表头还注明，2006 年 10 月 STEREO 发射后，起止时间与频率会合用两处观测。若只拿 Wind 单站谱复测，边界不吻合时先查观测视点和覆盖，不能把联合目录当作所有单站可见事件的完整标注。

保留第1–4列的起止日期和 UT，结束列只有月日，跨年候选要另验；第5–6列单位是 kHz，问号表示频率未定。1997-04-01 一行给出 14:00 到 14:15、8000 到 4000 kHz，可按日期取同日 CDF。即便端点都精确，两点割线也不等于峰附近的局部漂移率；须检查中间是否连续、是否换阶次或换带。

把射电记录和相关日冕物质抛射分表，保留原行、抓取版本和歧义备注。例如 1996-05-15 标有 uncertain，不宜用作无争议正例。第14列速度是日冕仪天平面速度，不是射电激波的真值。LASCO DATA GAP 表示缺观测，不能记作确认没有抛射。若研究检出率，分母还要从独立观测日志建，不能只数目录中已有的暴。
