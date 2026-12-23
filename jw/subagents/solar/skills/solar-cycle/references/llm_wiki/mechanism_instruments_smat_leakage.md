---
id: kb_mechanism_instruments_smat_leakage_001
type: mechanism
title: SMAT 大尺度鞍形纵场是太阳信号还是偏振泄漏？
source_type: literature
source_ref: "instruments002（限摘要） doi:10.1111/j.1365-2966.2008.13346.x; instruments003 doi:10.1111/j.1365-2966.2010.16745.x; instruments017 doi:10.1007/s41116-016-0005-2"
confidence: medium
status: canonical
valid_range: 怀柔 SMAT 历史全盘滤光偏振，需已知线位、调制顺序和观测年代
related_ids: ["kb_data_source_instruments_huairou_full_disk_001", "kb_concept_instruments_stokes_budget_001", "kb_mechanism_instruments_seeing_crosstalk_001"]
---

在互补偏振曝光差分中，一小部分强度 I 混入圆偏振 V，就可能把缓慢变化的仪器响应投到全盘纵场图。先在偏振域识别误差，再讨论以 G 表示的磁通密度；不能只从磁图上减常数。

证据分两步。Wang 等（2008，摘要）对 V 的非均匀模式作低频滤波和多项式拟合，示例中的跨仪器相关性不能证明太阳大尺度分量没有损失。后续同团队（2010，摘要、§2.1）用扫描谱研究 I→V 串扰，报道鞍形分布；其样本换算后约 50 G，蓝翼负、红翼正。两篇是方法演进，不是独立跨站复现。红蓝翼对应的谱线斜率不同，故偏振泄漏同号仍可能得到反号伪场。

检验时用独立日期的扫描资料拟合探测器坐标模板，保留原始 V 与各自标定后的双翼纵场。比较未校正、仅去均值和套模板三支，跟踪残差是随探测器位置固定，还是随日面特征移动；分速度、盘心距检查翼间差。若模板连同双翼一致、随日面转动的信号一起削弱，停止使用。强场可能脱离弱场响应（反演综述 §1），不能把历史幅度当统一改正值。
