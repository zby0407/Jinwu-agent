---
id: kb_concept_polar_field_observable_001
type: concept
title: 极区磁场观测量与代理边界
source_type: literature
source_ref: "Sun et al. 2015 10.1088/0004-637X/798/2/114 §2（arXiv:1410.8867 p.2）; WSO http://wso.stanford.edu/Polar.html ; Pal 2026 10.3847/1538-4357/ae4c5a 摘要"
confidence: high
status: canonical
valid_range: 日面极区视向磁场及其仪器特定的空间平均或派生代理；不自动等同于轴向偶极矩
related_ids: [kb_mechanism_babcock_leighton_001, kb_hypothesis_template_polar_precursor_001, kb_mechanism_hemispheric_coupling_001]
---

要从磁图构造极区场前兆，先说明测量、空间权重和缺区处理。以下量对同一张磁图可给出不同答案。

- 视向场 BLOS 是沿视线的分量。Sun 等在径向假设下除以 μ 估计 Br；接近临边不能无条件放大。WSO 的最靠极孔径随 B₀ 取样，不等于固定日面纬带。
- 在同一极冠内，像素径向场乘对应太阳表面面积并带符号求和得净磁通（如 G 乘 cm² 得 Mx），再除以有效面积才是平均场。记录目标面积、实测面积与填补比例；缺一半不能当作另一半为零。全局轴向偶极系数还按纬度投影全表面径向场，不能仅凭两张局部图唯一恢复。
- 项目诊断例：同口径南北场 N=+2 G、S=−2 G，算术平均为零但 (N−S)/2 为 +2 G。两极同号时，平均绝对强度仍可很大而差值接近零。逐像素取绝对值还会保留混合极性与噪声，不能判定反转。示例非实测。

分半球报告换号顺序、连续确认月份、可见季节与定标差。对同一签发日比较极冠平均、净磁通和全局偶极；若排名随孔径、投影或填补方式改变，应先调查几何敏感性，而不是把最好的相关解释为发电机机制。
