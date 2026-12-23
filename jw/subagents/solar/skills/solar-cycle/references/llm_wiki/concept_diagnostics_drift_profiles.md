---
id: kb_concept_diagnostics_drift_profiles_001
type: concept
title: III 类前沿、峰时和后沿不是同一个漂移率
source_type: literature
source_ref: "diagnostics103 doi:10.1088/1674-4527/14/7/003 §§2.1.3、2.3、2.4.1–3、3.2、4.2、5.3–4; diagnostics105 doi:10.1051/0004-6361/201732298 §§2.1–2.2、4.2、5.1、5.4，表2、图11; diagnostics115 doi:10.1051/0004-6361/202348175 §§2、3.2、4，附录A、图4"
confidence: medium
status: canonical
valid_range: 可分辨时间轮廓的孤立 III 类；文献数值限 LOFAR 30–70 MHz 选择样本
related_ids: ["kb_concept_diagnostics_drift_speed_001", "kb_mechanism_diagnostics_drift_scattering_001", "kb_data_source_diagnostics_drift_lv614_001", "kb_experiment_paradigm_diagnostics_drift_profile_test_001"]
---

每个频道可分别问三个问题：亮度何时越过上升半高、何时达到峰值、何时跌过下降半高？先扣本底，再按该频道的净峰值定义半高。两个半高时刻之差是持续时间；把每一类时刻跨频道连起来，才得到三条可分别计算漂移率的曲线。不能把上升历时当作前沿到达时间，也不要把半高到达与首次越噪声门槛混用。

Reid 与 Kontar 分析 31 次 III 类暴，用不对称轮廓拟合。其样本上升侧通常漂得比下降侧快；采用 Parker 密度分布和二次谐波时，前、中、后部平均推断速度依次约为光速的 0.20、0.17、0.15 倍。三者约束的是不同阶段的发射包络，不是同一粒子依次减速，更不是三组直接测得的能谱。

若低频持续时间变长，电子束纵向展宽是一种解释，频率相关的传播展宽也会拖后下降侧。复查时保留每频道原始轮廓、拟合残差和半高交点数；对多峰、削顶和尾部越出时间窗者作标记。改用实测交点或降采样后若排序消失，不能仅凭拟合结果估算束长增长率。
