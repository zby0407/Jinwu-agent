---
id: kb_concept_methods_seismology_001
type: concept
title: "阻尼扭折波如何约束冠环磁场，密度先验影响哪一项"
source_type: literature
source_ref: "methods148 arXiv:1903.05437v1 摘要; methods156 arXiv:2106.12243v1 摘要; methods207 doi:10.1017/CBO9780511616945.008 Goedbloed & Poedts 第7章 Summary"
confidence: medium
status: canonical
valid_range: "驻立扭折模、共振吸收解释及可测环长；不适用未辨模传播前沿"
related_ids: ["kb_hypothesis_template_methods_damping_001", "kb_concept_methods_posterior_001"]
---

横向位移时序给出周期和衰减时间，环长来自几何重建。把它们转换为磁场必须再指定模态、密度与结构模型；传播时间约束的是速度尺度，不是磁强计读数。将衰减归于共振吸收又引入横向非均匀尺度与内外密度比。

Arregui 等在驻立扭折模分析中同时推断场强和密度等量；所试先验对密度后验影响较大，对场强影响较小，加入阻尼时间对场强改变也小。这是该模型与数据的结果，并不推出任何环都无需密度信息。

分别给仅周期、加衰减、再加独立谱线密度的后验，传播环长投影误差并尝试另一阻尼模型。若改变基频与谐波指认就使场强区间分离，保留条件分支；不要以窄后验掩盖错模。
