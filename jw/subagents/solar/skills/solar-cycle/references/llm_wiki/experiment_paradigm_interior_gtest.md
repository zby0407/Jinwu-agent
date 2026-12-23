---
id: kb_experiment_paradigm_interior_gtest_001
type: experiment_paradigm
title: "把 g 模模板寻峰放回完整零假设"
source_type: literature
source_ref: "interior065 arXiv:1708.00259v1 摘要 doi:10.1051/0004-6361/201730460; interior009 arXiv:1804.04407v1 摘要 doi:10.1007/s11207-018-1313-6; interior010 arXiv:1903.03791v1 摘要 doi:10.1051/0004-6361/201935196; interior088 https://www.cosmos.esa.int/web/soho/mission-long-files GOLF D4.2 SVEL / FrequencyTables"
confidence: medium
status: canonical
valid_range: "有足够长 GOLF 速度序列、缺测窗和版本说明的离线审计"
related_ids: ["kb_concept_interior_gmode_001", "kb_experiment_paradigm_interior_window_001"]
---

冻结起点集合、分段长度、往返时间估计、允许的阶间隔和劈裂搜索范围。预先划分发现段和不重叠留段，禁止在后者重新选择模板。若分段后分辨率不够，改以独立序列验证或只报告灵敏度。

对保留背景功率谱、采样窗和测时相关性的无调制模拟，逐次重跑包含全部模板与起点的搜索，用每次最大统计量而非某一固定频点估计全局误报率。另向同背景盲注入已知调制，画检出率随幅度和起点的变化。

只有留段在预定容差内重现间隔、且显著超过全搜索噪声基线，才值得讨论劈裂解释。若纯噪声常命中或起点轻移即失效，停止推断核心转速；若注入本来也测不出，只能说试验无判别力。
