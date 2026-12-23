---
id: kb_experiment_paradigm_instruments_fmg_orbit_001
type: experiment_paradigm
title: FMG 磁通起伏：怎样分开轨道调制、本影饱和与真实演化
source_type: literature
source_ref: "instruments063 http://aso-s.pmo.ac.cn/sodc/dataArchive.jsp; instruments064 http://aso-s.pmo.ac.cn/asoswebsite/guide/FMG_Userguide_20230621.pdf; instruments072 doi:10.1007/s11207-023-02236-0; instruments073 doi:10.1007/s11207-024-02311-0; instruments074 doi:10.1007/s11207-024-02326-7"
confidence: medium
status: canonical
valid_range: 纵场固定波位资料；须有标定历史，只有 2-AR 时限于诊断
related_ids: ["kb_data_source_instruments_fmg_ar_001", "kb_data_source_instruments_asos_archive_001", "kb_concept_interior_los_001"]
---

窄带磁像仪在谱线固定翼位采样，卫星径向运动会改变有效采样位置，进而改变圆偏振与纵场的换算。另一种失真是强场本影内偏振响应不再单调。前者预期在多个区域随轨道相位共同变化，后者偏向暗核并依赖场强与日面位置；两者可以共存。

**已有依据。** Liu 等图 6–7 的订正针对当时线心蓝侧 0.08 Å 的采样，不是所有版本的通用系数。波位研究 §3、图 5–6 与 §4 示范响应随场强变化；其开放稿摘要写 5234.19 Å，§3 模型写 5324.186 Å，本影研究 §2 用 5324.19 Å。须查实际通道配置和版本，不能把两种拼写当两个通道。本影研究 §4 的 20 个活动区有位置与边界限制。

1. 按活动区和观测日成组留出；锁定波位、投影范围及共同视场，分暗核、半影和邻近稳定区，保留轨道径向速度、曝光和处理版本。仅有滤光图与纵场时不得伪造原始 Stokes V/I，也不重复校正已订正数据。
2. 以未追加处理为基线；具备必要原始量才分别做轨速响应订正、本影非线性订正和两者组合。留出集比较稳定区剩余轨速相关、暗核强度分箱下的纵场转折和边界不连续；在合成序列注入局部阶跃检验保真度。
3. 若消除了周期却也抹掉阶跃，拒绝该方案。若仅暗核偏差残留，不用统一比例再调全图。缺响应、速度或独立参照时只报敏感性；一段轨道上的同步变化不能确证磁通突变。

核对位置：instruments063 FMG 2-AR；instruments064 §5.2；instruments072 §§3–4 图6–7；instruments073 摘要、§§3–5；instruments074 §§2–4。
