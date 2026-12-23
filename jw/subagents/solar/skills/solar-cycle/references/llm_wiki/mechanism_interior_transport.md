---
id: kb_mechanism_interior_transport_001
type: mechanism
title: "法向感应方程约束的是磁通输运，不是完整等离子体速度"
source_type: literature
source_ref: "interior042 arXiv:0710.0546v1 式2–3、摘要; interior041 arXiv:0803.3472v2 摘要 doi:10.1086/589434; interior040 arXiv:1201.2451v4 摘要 doi:10.1088/0004-637X/765/2/98"
confidence: medium
status: canonical
valid_range: "理想电场、局地笛卡尔近似；z 指向外法向，h 表示水平分量"
related_ids: ["kb_concept_interior_fluxbook_001", "kb_concept_interior_tracking_001", "kb_experiment_paradigm_interior_velocity_001"]
---

Welsch 与 Fisher 式2–3 给出 ∂ₜBz=−∇ₕ·F，其中 F=Bz vₕ−vz Bₕ。第一项是在面内搬运法向场，第二项是横场穿过观测面的贡献。由磁图演化约束的是 F 的散度；即使时间采样完美，加入无散度输运仍能给同一 Bz 电影。

常写 Bz u=F。u 为磁通输运速度，不必等于水平等离子体速度，在 Bz 近零处更不能直接相除。沿场运动也不能靠理想感应方程恢复。Schuck 的模拟切片比较提示仅跟踪 LOS 图样容易漏掉涌现贡献。

比较候选解时附加独立多普勒约束和已知真值的合成切片。若两个解均闭合磁通却给不同能量通量，应报告不可辨识；扩散、谱线形成高度变化还会破坏这套理想闭合。
