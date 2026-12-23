---
id: kb_experiment_paradigm_methods_euv_holdout_001
type: experiment_paradigm
title: "用独立谱仪拆分 AIA 94 Å 响应误差和热结构误差"
source_type: literature
source_ref: "methods125 arXiv:1307.8045v1 摘要; methods122 arXiv:1109.0704v2 摘要、§II Numerical model; methods308 https://aiapy.readthedocs.io/en/stable/api/aiapy.calibrate.correct_degradation.html stable API calibration_version=10; methods149 arXiv:1210.2302v1 摘要、§II 开头"
confidence: medium
status: canonical
valid_range: "光谱与成像重叠的太阳时段；全日面积分和局部结构不混比"
related_ids: ["kb_concept_methods_aia_001", "kb_data_source_methods_atomic_001", "kb_concept_methods_dem_001", "kb_mechanism_atmosphere_hotstrand_001"]
---

同一组 AIA 通道反演出温度分布又回拟原通道，残差小并未验证响应。Boerner 等用独立光谱与有效面积卷积检验波长响应，又用全日面谱诊断调整温度响应。若沿用参与调整的原谱，不能再当独立外检。

将重叠日期整日分成校准与检验段。路径一直接把观测谱折成通道计数，核全盘掩膜、谱覆盖与时间差；路径二不用目标通道，以其他数据估热分布并预测目标计数。与未改响应的基线比，分活动水平报告有符号残差、饱和弃用和不确定度。

若路径一已偏，先查有效面积、退化修正和谱缺口；若仅路径二偏，原子模型、热分布简并和丰度仍相互竞争。全盘抵消的误差不能替局部热环背书，缺同视场谱就不作像元校准结论。
