---
id: kb_data_source_polar_field_001
type: data_source
title: 极区磁场观测数据（WSO/MWO/MDI/HMI与怀柔SMFT）
source_type: dataset_doc
source_ref: "Svalgaard, Cliver & Kamide 2005 (GRL 32, L01104); Sun et al. 2015 (ApJ 798, 114); WSO http://wso.stanford.edu/Polar.html; Huairou SMFT"
confidence: high
status: canonical
valid_range: 1976年至今直接磁像仪极区磁场记录（SC21–SC25）；跨仪器必须按instrument epoch单独定标，不可无校正直接拼接
related_ids: [kb_concept_polar_field_observable_001, kb_mechanism_polar_precursor_001, kb_data_source_polar_proxy_001]
---

直接测量太阳极区纵向或径向磁场的权威观测涵盖五大仪器时期，各仪器在空间分辨率、孔径纬度范围、谱线饱和因子与噪声水平上存在系统差异：

- **WSO（Wilcox Solar Observatory，1976–今）**：5250 Å 低分辨率极冠孔径（名义 $\sim 55^\circ\text{–}90^\circ$），长达近 50 年的最连续参考序列；受约 1.8 倍谱线饱和因子与年度 $B_0$ 倾角强调制，常需 20 nHz 低通滤波或按年极值窗口提取。
- **MWO（Mount Wilson Observatory，1967–2013）**：历史全盘磁图，与 WSO 交叉定标后可延伸 SC20 末期记录。
- **SOHO/MDI（1996–2011）与 SDO/HMI（2010–今）**：高分辨率空间磁像仪，支持全日面轴向偶极矩（$l=1, m=0$ 球谐分量）与径向场校正反演，但与 WSO 存在约 1.3–1.8 倍定标比例差异。
- **怀柔 SMFT（1987–今，含 1987–2001 / 2020–2023 等时期）**：35 cm 太阳磁场望远镜，采用 P0/P1 双平面差分法独立提供高信噪比极区纵向磁场测量，跨时期融合须采用统一 instrument epoch 管理。

## 使用规则

每次实验必须声明具体仪器、纬度孔径或轴向偶极矩定义、去 $B_0$ 季节调制方式与跨仪器定标系数来源。
