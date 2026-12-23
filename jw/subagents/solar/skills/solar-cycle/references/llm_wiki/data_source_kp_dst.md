---
id: kb_data_source_kp_dst_001
type: data_source
title: GFZ Kp 与京都 Dst：窗口、缺测和终值修订
source_type: dataset_doc
source_ref: "S37 https://kp.gfz.de/en/data; S38 https://wdc.kugi.kyoto-u.ac.jp/dstdir/; P64 doi:10.1029/2020sw002641; https://wdc.kugi.kyoto-u.ac.jp/hapi/info?id=hour_dst"
confidence: medium
status: canonical
valid_range: 固定格式、HAPI 与实时档案分别解析；标签可后验、输入须当时可见
related_ids: [kb_concept_geomagnetic_indices_001, kb_experiment_paradigm_geomagnetic_response_001, kb_data_source_solar_wind_omni_001]
---

GFZ 的三小时 Kp 每日八个 UT 窗，API 标窗起点而非发布时刻。混合文件 Kp_ap_Ap_SN_F107_nowcast.txt 中 Kp 缺测 −1.000，D=0 暂定，1/2 的 Kp 都已定值，区别涉及黑子数。按字典转三分级序号，留原码以便审计，不能把负缺测当极安静。

京都 WDC 的小时 Dst 列实时快报、暂定、最终及修订。定长格式缺码 9999；HAPI hour_dst 的缺码是 99999，标记为 UTC 小时窗中心 HH:29:30，带 versionCode，返回当下最佳可得版本。不要先取负峰再清缺测，或把最佳版当历史实时值。使用快报须核许可和更新声明。

建议统一保存 [window_start, window_end)、标签原时间、来源与版本、抓取及首次可见时间、数值和质量。先按各自整窗复原，再联结 L1 预测；不能把三小时 Kp 复制成三个独立小时。用于签发的历史指数只取已发布版本，标签固定核验版，再单独统计修订导致的跨级与谷值变化。
