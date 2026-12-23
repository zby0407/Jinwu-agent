---
id: kb_concept_methods_timelag_001
type: concept
title: "AIA 时间延迟图中的零值为何不是稳态加热证据"
source_type: literature
source_ref: "methods140 arXiv:1607.02008v1 摘要; methods122 arXiv:1109.0704v2 摘要、§II Numerical model; methods137 arXiv:1501.05000v1 摘要"
confidence: medium
status: canonical
valid_range: "同位置、共同覆盖的多通道光变；须区分无方差与高相关零滞后"
related_ids: ["kb_experiment_paradigm_methods_coherence_001", "kb_concept_methods_aia_001", "kb_experiment_paradigm_methods_registration_001", "kb_concept_atmosphere_timelag_001", "kb_experiment_paradigm_instruments_lag_window_001"]
---

先约定正延迟表示第二通道较晚，逐移位仅在共同有效样本上算归一相关。亮度恒定时方差近零，峰位置没有可靠含义；两条显著变化且同步的曲线才可能给出高相关零延迟。Viall 与 Klimchuk 的模拟和观测比较针对后者，不是把所有零值都判作脉冲加热。

同一过渡区随上方加热共同响应、多温响应重叠、共同指向抖动，都可能产生近零峰。保存峰高、峰宽、有效样本对数量、正负次峰及采样分辨率。将无定义、低信噪、无法分辨短延迟与可信同步分别编码。

以移位注入查符号，比较逐像素、随结构跟踪和偏移一个配准误差的结果；在共同曝光窗口重算。若零峰只沿强亮度梯度出现且随抖动校正消失，先排查几何。稳健的同步仍不能单独反演加热频率。
