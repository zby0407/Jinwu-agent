---
id: kb_data_source_atmosphere_comp_001
type: data_source
title: CoMP 冕外速度序列：由 Fe XIII 线对到双向传播功率
source_type: dataset_doc
source_ref: "https://www2.hao.ucar.edu/mlso/instruments/coronal-multi-channel-polarimeter CoMP 首段 Fe XIII、Stokes 及 Doppler; https://www2.hao.ucar.edu/mlso/mlso-analysis-tools/CoMP-Utilities COMP_BROWSER; https://mlso.hao.ucar.edu/mlso_data_calendar.php?calinst=comp CoMP calendar; doi:10.1088/0004-637X/697/2/1384 （摘要；arXiv:0903.2002v1 §II Instrument and Observations）"
confidence: medium
status: canonical
valid_range: MLSO 传统 CoMP，非 UCoMP；只用已核实扩展
related_ids: ["kb_mechanism_atmosphere_damping_001", "kb_experiment_paradigm_atmosphere_wavebudget_001"]
---

HAO 说明区分 Fe XIII 1074.7 与 1079.8 nm、Stokes 强度和偏振、由线翼得到的视向速度及由线比约束的密度。不要假定每份文件都有完整 Stokes 和两条线。按 Mauna Loa 观测日找档，UT 凌晨需查前一个当地观测日。用 COMP_BROWSER 对照 20150801 示例查级别与扩展表，记录波长、速度单位、质量掩膜和时间采样。

另须分开部署地点：Tomczyk 与 McIntosh 的 2005-10-30 序列取自 Sacramento Peak，并非上述 Mauna Loa 日历样例。其 §II 说明只用 Fe XIII 10747 Å 的三个波长采样和 I、Q、U，取质量较好的前 350 组。不能从这个例子读出第二条线的密度。

沿相干结构定义路径，统一正向并对速度构造距离–时间图。在波数–频率域分离两传播方向，保存窗函数、缺口和可分辨波长；先用已知方向的合成波检验变换符号。原文据此估计投影相速及内外向功率差。

视线混叠、路径截断和不同端点驱动也会造成不对称。只有单线时不补线比密度；只有投影速度功率时不报绝对磁能通量。相干方向未必等于三维场线。
