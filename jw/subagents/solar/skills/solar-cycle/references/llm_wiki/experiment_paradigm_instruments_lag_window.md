---
id: kb_experiment_paradigm_instruments_lag_window_001
type: experiment_paradigm
title: 多波段零滞后与假峰：保留缺口的时序对照
source_type: literature
source_ref: "instruments104（限摘要） https://www.cambridge.org/core/books/abs/practical-statistics-for-astronomers/sequential-data-1d-statistics/F453612624935E2FEDF0875090430EF3 第8章 pp.181–213 章摘要; instruments137（限摘要） doi:10.1093/mnras/stu1707 摘要，模拟与互相关显著性; instruments138（限摘要） doi:10.3847/0004-637X/828/2/76 摘要，模拟和实测曲线; instruments139（限摘要） doi:10.1088/0004-637x/738/1/24 摘要，六个 AIA 通道; instruments150 doi:10.1051/0004-6361/201424653 §§1–3.1，时间基准与 ISO-8601"
confidence: medium
status: canonical
valid_range: AIA 通道或联合光变序列；仅比较共同有效时段内的变化
related_ids: ["kb_concept_instruments_slit_clock_001", "kb_experiment_paradigm_instruments_fe_delay_001", "kb_concept_instruments_response_001", "kb_concept_atmosphere_timelag_001", "kb_concept_methods_timelag_001"]
---

互相关峰在零附近和没有变化是两回事。Viall 与 Klimchuk 的模拟及观测指出，高相关且零时滞需要同步变化；完全常数的序列甚至没有可归一的方差。不同通带的峰序可与冷却相容，却也受宽响应、视线叠加和共同驱动影响。

先约定正滞后为乙晚于甲。登记每个曝光区间、缺口及配准误差，冻结孔径、去趋势尺度和滞后搜索范围；按独立区域留出。在不规则采样下按实际时间差配对，报告每个滞后箱有效对数，避免用密集插值制造样本。比较原序列、去共同慢变和时间错位的对照。

零假设用两条彼此独立、但各自保有估计红噪声谱的模拟曲线，重新施加实际曝光与缺口；每次取全搜索范围最大相关而非只验已挑中的峰。另注入已知时移估计可辨下限，按观测段重抽。若峰宽跨零、符号随趋势项切换或同步仪器变化也给出同样强峰，不能报告定向传播。
