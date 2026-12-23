---
id: kb_data_source_diagnostics_drift_wind_001
type: data_source
title: Wind/WAVES 一分钟日谱的实测通道与插值网格
source_type: dataset_doc
source_ref: "diagnostics119 doi:10.48322/ys2k-6162 SPASE DS/PT1M，Description、WI_H1_WAV、Parameter #1–2; diagnostics120 https://spdf.gsfc.nasa.gov/pub/data/wind/waves/wav_h1/1997/wi_h1_wav_19970401_v01.cdf Epoch、Frequency_RAD2、E_VOLTAGE_RAD2 及 VAR_NOTES、VALIDMIN、FILLVAL; diagnostics121 https://cdaw.gsfc.nasa.gov/CME_list/radio/waves_type2.html 表头 NOTE 及 1996/05/15、1997/04/01 两行"
confidence: medium
status: canonical
valid_range: WI_H1_WAV 的 RAD1、RAD2；维数与异常值仅据 1997-04-01 v01 日文件
related_ids: ["kb_concept_diagnostics_drift_lanes_001", "kb_mechanism_diagnostics_drift_scattering_001", "kb_data_source_diagnostics_drift_lv614_001", "kb_data_source_diagnostics_drift_dh_catalog_001"]
---

复查行星际射电谱，先区分归一化电压和标定流量。Wind/WAVES 的 WI_H1_WAV 是一分钟 CDF 产品。RAD1 扫描 20–1040 kHz，RAD2 扫描 1075–13825 kHz。接收机模式可改变工作通道数，不能根据频轴数组长度反推当时独立测量了多少个频率。

以 1997-04-01 的 v01 为例，读取 E_VOLTAGE_RAD2 及其 DEPEND_0 和 DEPEND_1 指向的 Epoch、Frequency_RAD2。数组为 1440×256，首个时标是 00:00:30 UTC，频率网格间隔 50 kHz。变量说明 VAR_NOTES 提醒实际工作频道约二十个，其余为插值。次日或其他版本应重新读属性，不能把相邻网格当独立证据来缩小斜率误差。

先查填充值和有效范围，再取对数。该变量的 FILLVAL 为 −1×10³¹，VALIDMIN 为 0.5；当日还存在整行零，只匹配填充值会漏掉异常。保留原值与无效掩码，注明缺口和接收机切换。用目录给出的 14:00–14:15 UT 作候选窗，向两侧扩展检查本底与重叠谱带。可核查慢漂位置，不能据此分辨亚秒细纹，也不能直接与地面 SFU 数值拼接。
