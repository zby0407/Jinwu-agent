---
id: kb_concept_instruments_response_001
type: concept
title: 从光谱到窄带像：波长响应和温度响应是两层检验
source_type: literature
source_ref: "instruments116 doi:10.1007/s11207-013-0452-z 作者稿§2及§2.1、摘要; instruments118（限摘要） doi:10.1007/s11207-012-0208-1 摘要，六个 X 射线亮点; instruments101（限摘要） doi:10.1017/CBO9780511585968.006 第5章 pp.119–163 章摘要; instruments136（限摘要） doi:10.1088/0067-0049/203/2/26 摘要，多温情形"
confidence: medium
status: canonical
valid_range: 光薄日冕辐射的成像与光谱对照；不直接套用光厚色球线
related_ids: ["kb_experiment_paradigm_instruments_aia_eve_001", "kb_experiment_paradigm_instruments_dem_test_001", "kb_concept_instruments_eve_blend_001"]
---

给一条实测光谱预测相机计数，问题是哪些光子能转成 DN。Boerner 等 §2 将有效面积和每光子的增益合成波长响应。若输入是能量谱先按光子能量换算，按波长积分时保留谱元宽度；若是单位立体角的谱辐亮度还需匹配像元张角。不要把“通带中心所在的一根线”当作整个通带。

从温度分布预测计数则还需计算各温度下的线和连续谱，涉及原子数据、丰度、电子分布和离化平衡。历史上 94 Å 的缺线与六个亮点比较中 131 Å 的 Fe VIII 发射率问题，说明即使光度链闭合，温度响应也可能有偏；旧研究中的经验因子不得直接叠加到新响应表。

把同一孔径的实测光谱和模型合成光谱分别折叠。两者都错先查采样、杂散光、谱覆盖与有效面积；只有模型错才进一步检验原子库或多温结构。缺少独立光谱时，不能凭一个通道的残差区分仪器退化和谱模型不全。
