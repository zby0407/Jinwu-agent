---
id: kb_data_source_huairou_smft_polar_1987_2001
type: data_source
title: 怀柔 SMFT 极区磁场历史归档：观测模式、分期标定与 .dat 代理
source_type: dataset_doc
source_ref: "国家天文台 https://www.nao.cas.cn/qtsb/202203/t20220330_6416208.html ; NADC https://nadc.china-vo.org/ai/cms/article/view?id=4 ; SHDA https://sun.bao.ac.cn/SHDA/intro.html ; Su et al. 2024 10.3390/universe10080314 §1、§2.1、表1/3 ; Bai et al. 2014 10.1093/mnras/stu1711 及 arXiv:1409.4869 §§2–4；工程口径见 load_polar_huairou.py、build_features.py"
confidence: medium
status: canonical
valid_range: 1987–2001 .dat 为分期工程强度代理；跨仪器对照须查实际样本和标定，不能独立预报活动周
related_ids: [kb_data_source_polar_field_001, kb_experiment_paradigm_polar_precursor_001, kb_data_source_huairou_smft_polar_1987_2017, kb_data_source_huairou_smft_polar_2020_2023]
---

怀柔太阳观测站（HSOS）有长期磁场数据，不能由年份跨度推出可直接预测活动周的连续极区序列。研究第一步是向档案方索取逐帧清单、指向、观测模式、谱线采样、偏振手性、仪器变更和校准记录；列出每年各半球有效日与缺口，再决定验证范围。

## 先分清观测对象

- 国家天文台设备页称 35 cm SMFT 1985 年投用，Su 等表 1 列 1984；两处口径待台站核实。其典型视场面向活动区，Fe I 5324 Å 光球矢量、Hβ 色球视向场与速度场分列。不要把 SMFT 和 10 cm 全日面 SMAT 当同一仪器。
- SHDA 的“太阳磁场速度场”列 1987–2011 整编范围；NADC“向日葵”分列 35 cm 活动区矢量与 2007 年起全日面等资料，需按站点申请。不能由此推定可下载 npl/spl 极区帧，或把 Hα 图像当磁场。
- 本库历史 .dat 样本为小端有符号 16 位大视场 512×512 图像加尾记录，npl/spl 指示北/南候选，不能替代坐标。项目加载器用顶部或底部 100 行，扣中心 256×256 中位数后取像素绝对偏差的中位数 field_mean_abs，再按日、月汇总。它受噪声、背景区和指向影响，既非高斯单位净场也不能定反转；代码围绕事后极小期的双侧窗口只宜回顾，不是可签发输入。

## 由偏振到跨仪器标定

Su 等式 1 的弱场近似把纵场关联到 V/I；横场依赖归一化线偏振，不能复用纵场系数。SMFT 常规 V 在 Fe I 线心蓝侧 0.075 Å、Q/U 在线心。表 3 的多组系数来自不同方案，不是历年生效表；串扰、零点和强场饱和要另查，不能给无偏振定义的 .dat 套系数。

Bai 等对 2012-11-12 NOAA 11611 做六波长全 Stokes 反演，和 SDO/HMI 同场配准、平滑到约 3″ 后比较。黑子区总场与宁静区纵场不是同一回归，不能外推为极区或全历史统一乘数。若没有同期重叠和可信符号，只报分期代理，不拼接绝对幅度。
