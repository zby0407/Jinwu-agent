---
id: kb_concept_methods_window_001
type: concept
title: "不规则采样下 Lomb–Scargle 峰与观测窗的别名"
source_type: literature
source_ref: "methods132 arXiv:1703.09824v1 摘要、§I.1–I.2; methods312 https://docs.astropy.org/en/stable/timeseries/lombscargle.html 8.0.3 frequency grid / autopower; methods133 arXiv:astro-ph/0412697v1 摘要"
confidence: medium
status: canonical
valid_range: "非均匀时间戳、有限曝光的标量测光；非平稳爆发须另建包络"
related_ids: ["kb_data_source_methods_gbm_001", "kb_experiment_paradigm_methods_qpp_test_001"]
---

Lomb–Scargle 在候选频率比较正弦拟合，不会补回未观测的相位。Astropy 的频率是单位时间的周数，不是角频率；自动网格依赖基线和平均采样尺度，搜索上限并非不均匀序列的物理奈奎斯特界。

从实际曝光中点构造时间窗，画各试探频率下单位复相量之和的模平方并归一。用单频注入比较主峰和窗旁瓣的相对位置；改变观测间隙或分段后若峰分家，先报告别名族。扩大网格密度有助于定位峰，不会延长观测基线。

用实际积分时间平均注入信号，加回计数误差和有色背景；冻结频率上下限、浮动均值及权重，再比较全频最大值。若存在两个可互相冒充的峰，优先补不同相位的观测，而不是以更小的形式拟合误差选真周期。
