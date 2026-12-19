---
id: kb_experiment_paradigm_hemispheric_asymmetry_001
type: experiment_paradigm
title: 半球不对称诊断实验
source_type: literature
source_ref: "Norton, Charbonneau & Passos 2014, SSR 186, 251; Veronig et al. 2021, A&A 652, A56"
confidence: high
status: canonical
valid_range: 基于SILSO半球黑子数（1992–今）或定标后RGO/USAF黑子面积（1874–今）的南北半球振幅差与相位差诊断
related_ids: [kb_concept_hemispheric_asymmetry_001, kb_concept_hemispheric_asymmetry_index_001, kb_data_source_hemispheric_sunspot_001, kb_mechanism_hemispheric_coupling_001]
---

半球不对称诊断实验用于检验南北半球相位异步是否解释了全日面双峰（Gnevyshev Gap）形态与极区反转不同步，并检验分半球预测是否优于全日面汇总模型。

## 最小实验设计

1. **双指标并行**：同时计算绝对差 $\Delta = N - S$ 与带最小活动门槛的归一化不对称指数 $A = (N-S)/(N+S)$；
2. **相位滞后测量**：对每个周期的平滑南北序列计算互相关最优滞后 $\tau_{NS}$ 与各自达峰时刻差，检验是否符合 $|\tau_{NS}| \lesssim 2\text{ yr}$ 的强耦合上界；
3. **分半球 vs 全日面外推对照**：在同一回测切分下比较“分别预测南北半球再求和”与“直接预测全日面总数”的样本外 MAE，验证拆分是否带来净增益或反而增大噪声。
