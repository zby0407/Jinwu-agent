---
id: kb_data_source_jw_fd_v2_001
type: data_source
title: JW-FD_V2 十五年多模态太阳耀斑预测数据集与官方基线
source_type: dataset_doc
source_ref: "Shao 等：期刊 JW-FD 10.3390/universe12090281 摘要；ScienceDB JW-FD_V2 10.57760/sciencedb.019mg 发布说明；arXiv:2608.19195v3 式2、表3–9、Data Availability。分数只据 v3 表9，非独立复现"
confidence: high
status: canonical
valid_range: 2011–2025 SDO/HMI LOS 活动区裁剪；期刊与 V2 分版，ScienceDB ±800 G 发布包不等于论文全部实验输入
related_ids: [kb_data_source_hmi_sharp_001, kb_data_source_goes_flare_catalog_001, kb_data_source_noaa_solar_region_summary_001, kb_data_source_flare_benchmark_datasets_001, kb_experiment_paradigm_flare_sota_benchmark_protocol_001]
---

JW-FD 不是单一版本。比较耀斑预报前冻结下载标识、文件校验值、区号划分、事件表和裁剪设置；论文、数据发布页、预印本来自同一研究线，不算独立复现。

## 先分发布物

- Universe 2026 期刊摘要：3,064 区、1,991,247 帧，24 h ≥C1/≥M1 初步建议 1,000 G。不要配上 V2 的区号或成绩。
- ScienceDB 的 JW-FD_V2：3,083 区、2,003,969 帧。补回非“+”事件，2011 年 9 月增 19 区至训练集，改正 11430、13614 标签。更新标签即使区号不变也会改变基率。此记录仅 ±800 G 档，600×600、12 min、PNG 8 位零场映为 127；不含原 FITS 或其他截幅 PNG。不要从视频帧反算物理量。
- arXiv v3（2026-11-14）表 3–5 描述更全的管线：HMI 视向磁图、SRS、NOAA XRA；66 列中仅 29 个磁特征，28 个二元标签和 7 个最强等级都是目标，另有 2 个文件字段。式 2：对时刻 t、同区、达到阈值的事件，t < Begin ≤ t+h 才为正；不是峰时或含 t 的窗口。时效 1/3/6/12/24/48/72 h，阈值 ≥C1/M1/M5/X1。

## 哪些数可以比较

表 6 按区分层拒绝采样 seed 3970，训练/验证/测试 2469/307/307 区。验证、测试稀有标签比例参与切分筛选，不是未来盲测。24 h ≥M1，表 7 测试为 11,113/197,043 帧。表 8 的 Swin-B 800 G 固定阈值 0.5，测试 TSS 0.6746；表 9 在验证集选最大 TSS 后，Swin-B 为 0.6960（ROC-AUC 0.9178，PR-AUC 0.3758，FAR 0.8103），但 ResNet-152 的 PR-AUC 为 0.3923。29 特征 SVM 的 TSS 0.6125。不同指标胜者不同，改按时间外推必须重训。

## 两笔不能混的账

表 3 注释的 18,986 是 2011–2025 有区号事件；总表 21,506 还含 2010 或无区号事件。**未解差异**：表 7 的 24 h ≥M1 正帧 79,471 + 12,809 + 11,113 = 103,393，比同稿 p.15 数据声明与 ScienceDB 的 103,626 少 233。须按同版三个分区逐区逐时去重，核端点、缺帧和修正标签后重计。不能自行择数、归因或把正帧当独立事件。
