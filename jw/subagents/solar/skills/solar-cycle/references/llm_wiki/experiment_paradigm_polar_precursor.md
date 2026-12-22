---
id: kb_experiment_paradigm_polar_precursor_001
type: experiment_paradigm
title: 极区前兆历史验证：怀柔磁场与活动周峰值预测
source_type: literature
source_ref: "前兆与反例：Kumar et al. 2021 10.3847/1538-4357/abdbb4、Cameron & Schüssler 2007 10.1086/512049（摘要）; https://www.sidc.be/SILSO/cyclesmm ; http://wso.stanford.edu/Polar.html ; 本库怀柔 2020–2023 审计；下列为建议设计"
confidence: high
status: canonical
valid_range: 签发日可得的分期极场或代理；预测下一活动周平滑月峰高，不直接给出第26活动周数值
related_ids: [kb_mechanism_polar_precursor_001, kb_data_source_polar_field_001, kb_data_source_polar_proxy_001, kb_data_source_silso_001, kb_experiment_paradigm_backtest_001, kb_data_source_huairou_smft_polar_1987_2001]
---

要检验怀柔磁场数据对下一太阳活动周的预测价值，分开两个问题：能否重建有符号极区场？它在长序列之外有无新增预报力？Babcock–Leighton 机制给出极向场再生、差分自转生成环向场的动机，不保证每种光球代理都有效。

## 预先锁定任务

目标为 SILSO V2.0 下一周 13 个月平滑月峰高；峰时另评，未定峰不评分。以固定日历节奏滚动签发，提前登记每周主签发点的在线选择规则。例如南北新极性各连续若干个有效月确认后，在预定滞后签发，确认月数和滞后仅在训练期定；未确认则按预案回退基线并报覆盖。Kumar 等的反转后约四年是候选时标，不可事后重找最后一次过零。按未来极小期倒数会混入新周增长率（Cameron & Schüssler）。

## 两阶段验证

1. 先列年代×半球×月的有效日数、缺口和发布日。怀柔 SMFT 的计数、V/I、标定场分层；无手性、坐标或单位证据，不估有符号前兆。以同日同孔径 HMI 留段校准，按同一采样重算参考序列检验选择偏差。库内 2020–2023 审计未过，不能假定已有连续极场；不能只凭活动区磁图补极冠。
2. 候选例：固定尾窗内分别求南北有符号等日权均值 N、S，再取 |N−S|/2 作偶极型幅度代理，绝非全球轴向偶极矩；保留 N、S 和反转标志。单半球缺失不补零，不把像素绝对值均值代入。对 WSO 同样核中心窗结束与发布延迟。
3. 整周向前留出。共同签发点比较此前已定峰均值、最近已定峰、固定 WSO 单变量线性前兆；再以怀柔替代或在同折加入怀柔。同步比较仅有黑子数的对照，另报仪器缺失时的全签发回退结果。所有定标、窗口和特征选择只用当时历史，模型自由度接近可用周数就停止拟合。
4. 逐周列预测、真值、提前量、误差、相对基线绝对误差差值；汇总 MAE/RMSE，改变纬带、B₀ 季节、异常周和定标范围。若增益只在事后选窗或单一周存在，不支持新增技能；交集不足只交付观测互校及前瞻验证计划。对第 26 活动周冻结截至签发的快照，未来涌现只作情景，不给无依据点报。
