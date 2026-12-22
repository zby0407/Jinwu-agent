---
id: kb_experiment_paradigm_rare_event_metrics_001
type: experiment_paradigm
title: 稀有耀斑事件的概率与列联表评价
source_type: literature
source_ref: "Jolliffe & Stephenson 2012 Forecast Verification 2e Ch.1 §1.1.1、§1.4 https://catalogimages.wiley.com/images/db/pdf/9780470660713.excerpt.pdf ; Saito & Rehmsmeier 2015 10.1371/journal.pone.0118432 摘要; Leka et al. 2019 10.3847/1538-4365/ab2e12"
confidence: high
status: canonical
valid_range: C/M/X超阈值二元预测；结果解释必须附目标基率、样本量和事件定义
related_ids: [kb_experiment_paradigm_probabilistic_calibration_001, kb_experiment_paradigm_flare_chronological_backtest_001]
---

X 级耀斑很少，高准确率可能只是总报无事件。Forecast Verification 第 2 版第 1 章的气象例子里，准确率约 96.6% 仍不如总报无事件的 98.2%；这不是耀斑成绩。预报质量还不等于行动收益，阈值要说明漏报和空报代价。

## 列联表先报计数

按一行一个预报实例，列 TP 命中、FP 空报、FN 漏报、TN 正确否定。验证集锁定决策阈值，测试不改。明确采用下列定义，分母为零记未定义，不把该折静默删除：

- POD（召回）= TP/(TP+FN)，precision（精确率）= TP/(TP+FP)，空报比 FAR = 1−precision。
- 假阳性率 FPR = FP/(FP+TN)，不是 FAR。TSS = POD−FPR；CSI = TP/(TP+FP+FN)。另报 HSS 时附随机符合的参照定义。
- 演算：1000 个实例中 10 个正例，TP=8、FP=40，召回 80%，FPR 约 4%，却有 40/48 的警报落空。高 TSS 不保证少空报。

## 不只看排序

Saito & Rehmsmeier 指出不平衡时 ROC 的视觉优势可能掩盖正预测中真阳性的占比。并列 ROC-AUC、PR 曲线、测试基率，注明 PR-AUC 积分法或 average precision，跨基率不直接排名。另算 Brier 技巧和可靠性。按活动区或时间块配对重采样模型差值，逐事件查漏报；单个爆发产生的重叠正帧不是多个独立成功。
