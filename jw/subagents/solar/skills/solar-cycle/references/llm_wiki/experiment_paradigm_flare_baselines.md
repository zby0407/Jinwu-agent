---
id: kb_experiment_paradigm_flare_baselines_001
type: experiment_paradigm
title: 耀斑预测气候率、持续性与双层强基线规则
source_type: literature
source_ref: "Bobra & Couvidat 2015 10.1088/0004-637X/798/2/135，arXiv:1411.1405v1 §§2.1–2.2、3.2; Leka et al. 2019 10.3847/1538-4365/ab2e12; Camporeale & Berger 2025 10.1029/2025SW004546; Shao et al. arXiv:2608.19195v3 表9"
confidence: high
status: canonical
valid_range: GOES阈值全日面或活动区概率预测；基线必须区分“业务底线基线”与“数据集强SOTA基线”，并使用与候选相同的历史可用信息与切分协议
related_ids: [kb_data_source_swpc_flare_forecast_archive_001, kb_data_source_jw_fd_v2_001, kb_experiment_paradigm_flare_sota_benchmark_protocol_001, kb_experiment_paradigm_probabilistic_calibration_001, kb_experiment_paradigm_rare_event_metrics_001]
---

耀斑预测先固定“哪个区或全日面、何时签发、预报多久、以起时还是峰时归窗、什么等级”。用同一测试实例比两层基线，不能只击败一个受限的冻结特征线性探针就宣称领先。

## 基本参照

训练期气候率、签发前已结算的同长度窗口持续性，再加带正则的逻辑回归。活动区可从已发布的 SRS 分类、历史耀斑、总磁通起步；全日面按 UTC 日及提前量匹配 SWPC 原报。条件气候率只在训练中分层。对二元决策和连续概率分别评分；持续性若直接报 0/1 要明说。

## 同任务强对照

- SHARP 矢量参数可对照 Bobra & Couvidat 的 SVM，但原研究把正例磁图取在已知 ≥M1 耀斑峰前恰 24 h，负例又分未来 24 h 安静及前后 48 h 安静两种；这种抽样与固定时钟逐次签发不同。改作业务检验时应按真实签发网格重建分母，分区向前重训、另留校准集，不能直接移植论文 TSS 或将 SVM 间隔当概率。
- JW-FD_V2 的视向图像按 arXiv v3 表 9 比较：seed 3970 区隔离、800 G、24 h ≥M1、验证集选阈值；Swin-B 的测试 TSS 0.6960，29 特征 SVM 为 0.6125。不是期刊旧版分数，也不是时间外推。换分区、图像保真度、波段或标签须在新协议重训端到端图像强基线和表格基线。
- 同时报告覆盖、缺报、自然基率、可靠性与分块配对差值；只在单一指标获益就限定主张。公开榜单是复核入口，不是本次独立复现。
