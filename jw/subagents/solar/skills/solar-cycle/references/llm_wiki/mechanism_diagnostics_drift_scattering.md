---
id: kb_mechanism_diagnostics_drift_scattering_001
type: mechanism
title: III 类射电暴的传播展宽、指向性与时间延迟
source_type: literature
source_ref: "diagnostics103 doi:10.1088/1674-4527/14/7/003 §§2.1.3、2.3、2.4.1–3、3.2、4.2、5.3–4; diagnostics112 doi:10.1093/mnras/stad325 §§4.2–4.5、5.2–5.4，图3、表1及讨论; diagnostics114 doi:10.1051/0004-6361/202140998 §§2.1、3.2、4.1; diagnostics115 doi:10.1051/0004-6361/202348175 §§2、3.2、4，附录A、图4"
confidence: medium
status: canonical
valid_range: 行星际多航天器可交叉识别的 III 类脉冲；区分射线追踪预期与观测约束
related_ids: ["kb_concept_diagnostics_drift_speed_001", "kb_concept_diagnostics_drift_profiles_001", "kb_concept_diagnostics_drift_harmonics_001", "kb_data_source_diagnostics_drift_wind_001", "kb_experiment_paradigm_diagnostics_drift_profile_test_001", "kb_mechanism_diagnostics_image_scatter_001"]
---

接收时刻等于发射时刻加传播用时。若各频率只差同一个常量，脊线整体平移；若低频延迟更多，峰时曲线会被拉开，同一频差对应的表观漂移绝对值变小。散射还可让同一发射脉冲沿不同路径陆续到达，使下降尾部变长。不能把接收端的全部持续时间都记作电子注入时间。

密度起伏具有方向性时，射线追踪得到的强度随视角分布对散射各向异性敏感。强度随方位改变，是否意味着时间宽度也必须改变？Chrysaphi 等要求至少三艘航天器看到同一暴且其中一处有相关原位郎缪尔波，在筛出的九次事件中，未见升降时标随观察角一致变化。这不排除散射；各方向都可展宽，也不能外推到未入选的弱暴或重叠暴。

比较时分别记录原始峰时、光行时修正、近似匹配的频道中心及积分时间。为比形状而对峰平移的曲线，不能再用来测绝对时延。把模拟信号通过各接收机相同的采样流程，再看能否同时解释相对强度、脉宽和峰时差。若只拟合强度就推回唯一的束速或注入历时，证据不足。
