---
id: kb_mechanism_interior_helium_001
type: mechanism
title: "氦电离层为什么在频率二阶差分中留下起伏"
source_type: literature
source_ref: "interior014 arXiv:0911.5044v1 §2 图1–2; interior006 arXiv:astro-ph/0403485v1 §§II–III MIX1 doi:10.1086/421110; interior015 arXiv:astro-ph/9702162v1 摘要; interior087 https://bison.ph.bham.ac.uk/portal/results 2026-03-04，weeding 后四列频率集 doi:10.25500/edata.bham.00001573; interior083 https://nso.edu/data/nisp-data/helioseismology-mrv1z/ Example mrv1z170721.txt 表头与 ℓ=0 前三行；Technical Specifications"
confidence: medium
status: canonical
valid_range: "太阳及类太阳低度 p 模；声学突变与包层氦的模型定标"
related_ids: ["kb_concept_interior_ratios_001", "kb_mechanism_interior_overshoot_001", "kb_data_source_interior_spectra_001"]
---

氦部分电离改变第一绝热指数，声波穿过局部快速变化的层时，相位响应随频率起伏。Houdek 与 Gough 区分氦电离、对流区底和更浅层的贡献。所谓 acoustic glitch 指结构随声学坐标快速变化，不是仪器坏点。

在固定 ℓ 下取相邻三阶频率的二阶差分（前后两项之和减两倍中项）。这会削弱平缓背景，也会放大噪声并让相邻差分相关。拟合时保留浅层平滑项及对流区底分量，比较去掉氦项后在留出径阶的振荡残差。

可用 GONG mrv1z170721.txt 示例表自检：ℓ=0、n=13–15 的频率依次为 1957.3336、2093.3970、2228.4424 μHz，中项二阶差分为 −1.0180 μHz。暂按三行独立，用表中误差平方以 1、4、1 加权再开方得 0.446 μHz。这个单点只检验读表与运算，不足以辨认振荡相位。

只有经不同状态方程与组成的模型标定后，振幅才约束包层氦。若变换频带即可交换两种声学深度解，报告多解；跨极小期的信号差不等于太阳氦丰度在几年内改变。
