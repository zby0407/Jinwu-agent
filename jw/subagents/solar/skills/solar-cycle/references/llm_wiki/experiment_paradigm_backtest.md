---
id: kb_experiment_paradigm_backtest_001
type: experiment_paradigm
title: 跨活动周向前回测与留一敏感性
source_type: derived
source_ref: "Hyndman & Athanasopoulos, Forecasting: Principles and Practice 3e §§5.2, 5.10 https://otexts.com/fpp3/toolbox.html ; Roberts et al. 2017 10.1111/ecog.02881、Kapoor & Narayanan 2023 10.1016/j.patter.2023.100804 摘要；太阳任务为方法迁移"
confidence: medium
status: canonical
valid_range: 已知观测与发布截止时间的活动周级特征和已结算目标；小样本只作探索
related_ids: [kb_concept_sunspot_cycle_001, kb_mechanism_babcock_leighton_001, kb_experiment_paradigm_feature_ablation_001]
---

时间序列交叉验证要按预测起点滚动（Hyndman & Athanasopoulos §5.10）。逐活动周留一（LOCO）若训练含未来周，回答的是某周影响多大，不是当时能报多准。Roberts 等讨论分块可减轻相关样本泄漏，也会改变外推难度；分块方式应匹配预期用途。

## 一折如何重放

1. 建账：目标周、签发时刻 t、输入窗口结束日、实际发布日、修订版本、标签确认日。训练标签和输入必须在 t 前已知；测试特征只来自 t 时已发布资料。只有最终修订库则称伪实时回算，声明未能消除的修订偏差。
2. 依时间先后只扩充过去的训练周；数据不足的早期折注明跳过。内层同样前推，重做插补、跨仪器标定、标准化、窗口与参数选择。按 Kapoor & Narayanan 的泄漏审查思路逐列记录可见性；事后极小期、居中平滑与全样本标定均需检查。
3. 同一截止日、相同可评分周比较历史均值、最近已定值（§5.2）和预注册单一前兆。多次更新按提前量分层，不能用每月误差假装独立周。缺报率、回退策略和条件成功率并列。
4. 分周列预测、误差、区间及相对基线差值，再报 MAE、RMSE；检查去掉单周是否改排名。双峰、错相和仪器切换另做诊断。极少数周的重采样不能制造新信息；样本不足时报告误差范围和假设敏感性，不承诺稳定覆盖。
