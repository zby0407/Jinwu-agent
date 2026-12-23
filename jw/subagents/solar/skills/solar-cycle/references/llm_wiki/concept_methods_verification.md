---
id: kb_concept_methods_verification_001
type: concept
title: "太阳日冕 MHD 的三道检验：解对方程、重建体场、解释太阳"
source_type: literature
source_ref: "methods101 arXiv:0804.0402v1 摘要、§II Basic Equations; methods107 arXiv:2001.03721v1 摘要、§I（GT 比较）; methods115 arXiv:1105.6306v1 摘要、§2 Basic equations"
confidence: medium
status: canonical
valid_range: "已知边界的单流体计算与光球驱动重建；不含动理学加速"
related_ids: ["kb_experiment_paradigm_methods_emergence_001", "kb_data_source_methods_tests_001", "kb_mechanism_magnetic_reconnection_001"]
---

磁流体力学（MHD）程序能传播波、捕捉激波，验证的是离散器能否解选定的方程；把涌现模拟裁成一层磁图再重建上方体场，问的是边界丢了多少信息；在真实活动区比较未参与驱动的日冕观测，才开始约束物理模型。三步的参照物不同。

Athena 的多维试题与 Bifrost 的激波、散射和热传导分项测试给出第一类证据。Toriumi 等的四套重建都形成磁绳，但几何和能量并不一致：连第二步也不能由“看起来像”替代。数值真值仍由母模型产生。

项目选模时给三张结果表分别填离散误差、盲留体场误差、经仪器响应后的残差。若前两项稳定而谱线系统性偏窄，先查视线叠加、未解析速度和合成模型；不要用调大磁扩散去同时抹平三类残差。
