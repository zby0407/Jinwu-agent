---
id: kb_experiment_paradigm_flare_chronological_backtest_001
type: experiment_paradigm
title: 耀斑预测时间推进与活动区隔离回测
source_type: literature
source_ref: "Ahmadzadeh et al. 2021 10.3847/1538-4365/abec88 §§2.1,2.3,6.3; Roberts et al. 2017 10.1111/ecog.02881 摘要; Kapoor & Narayanan 2023 10.1016/j.patter.2023.100804 摘要；以下为设计建议"
confidence: high
status: canonical
valid_range: 具有issue_time、活动区/事件组标识和重叠观测窗的太阳耀斑分类或概率预测数据
related_ids: [kb_concept_forecast_time_availability_001, kb_data_source_hmi_sharp_001, kb_experiment_paradigm_rare_event_metrics_001]
---

按活动区隔离检验“未见过的区”，按未来时间推进检验“未来业务”。两者都做才可同时讨论，随机逐行切分不能代替任一。Ahmadzadeh 等在 SWAN-SF 上以 12 h 观测窗、1 h 步长预测随后 24 h 的最强等级；相邻行共享约 11 h 输入，还可能指向同一次耀斑。实验 D 的分段内随机抽样比分段间评估乐观，不是可从新模型分数统一减掉的常数。

## 每折审计

1. 以签发时刻 t 记录实际可用的首末观测、发布时间、预测窗口和标签结算日。设未来测试从 T 开始：训练标签必须在 T 前结算；若要求窗口不相交，训练最后一个标签窗还须在首个测试输入窗开始前结束。对临界样本按时间区间逐条检查，不机械空出一行。
2. 对共享同一事件、区域轨迹、重编号或重叠裁剪的样本建组；跨边界组从一侧剔除并记录损失。若允许历史已见区延续到未来，单报该情景及严格未见区结果。分块会引入不同相位和基率，不能把所有落差都归为泄漏。
3. 仅用外层训练内部的早段拟合缺测处理、缩放、特征和重采样，后段做选择及概率校准；测试保留自然基率。记录每列来源和可见时间，排除事件后统计、整段最大值及最终版边界。
4. 按签发日、活动区、独立事件分别数样本，检查各折交集；固定相同信息与测试日，重训持续性以外的基线。若仅随机切分领先，撤回未来泛化主张。
