---
id: kb_experiment_paradigm_instruments_sp_joint_001
type: experiment_paradigm
title: SOT-SP 与 HMI 场强不一致：几何、填充因子还是分量定义？
source_type: literature
source_ref: "instruments114 https://www2.hao.ucar.edu/csac/csac-data/sp-data-description Level 1/1.5/2/2.1；MERLIN Application to Hinode/SP Data；2026-12-23 查阅; instruments145 doi:10.3847/1538-4365/aca539 作者稿摘要、§I 结果概述、§II 开头; instruments152（限摘要） doi:10.3847/1538-4357/aa97e3 摘要，NOAA 11084 的14幅图; instruments024（限摘要） doi:10.1017/CBO9780511536250.012 第5章 Solar polarimetry，pp.64–86，公开 Summary（10.1017/CBO9780511536250.006）；第11章 pp.199–219 章摘要（10.1017/CBO9780511536250.012）"
confidence: medium
status: canonical
valid_range: 同步光球磁测，限定两种产品共同可测的分量；不推导怀柔换算系数
related_ids: ["kb_data_source_instruments_sot_levels_001", "kb_concept_instruments_sp_depth_001", "kb_concept_instruments_hpc_geometry_001", "kb_data_source_hmi_sharp_001"]
---

两项证据需同时解释。Sainz Dalda 以 NOAA 11084 的 14 幅图比较反演，填充因子假设对谱斑等区域影响很大。跨多年扫描的几何研究又发现历史 SP 二级图像素尺度和指向偏差。若先用磁场差最小化来找位置，就可能把反演差异拟合进坐标。

建议按整活动区留出。先用逐缝时刻构造 HMI 对照并在连续谱上拟合几何，冻结后以独立结构验证尺度和偏移；匹配空间响应与掩膜。分别在本影、半影和谱斑比较：先看共同定义的视向量，再在分量和消歧一致时看横向量。CSAC 的 SALPHA 是磁化填充份额，不能把本征场强与像元平均磁通密度混作一个回归目标。

在相同样本上依次改变位置校准、采样和填充假设；可重反演时比较自由与固定填充，否则标为不可区分。报带符号中位差、分位跨度及其对磁场梯度和盘位的依赖。若差异集中在边界且随小位移反号，否定单一磁标定斜率；旧版几何修正也不能盲加给新版。
