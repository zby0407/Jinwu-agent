---
id: kb_mechanism_atmosphere_mixing_001
type: mechanism
title: 横波驱动的边界涡旋：混进热物质还是原位增热
source_type: literature
source_ref: "doi:10.1051/0004-6361/201730598 （摘要）; doi:10.1051/0004-6361/201937332 （摘要）; doi:10.3847/1538-4357/aab34f （摘要）"
confidence: medium
status: canonical
valid_range: 有内外温差的三维驱动环；模型与合成像对照
related_ids: ["kb_mechanism_atmosphere_damping_001", "kb_experiment_paradigm_atmosphere_wavebudget_001"]
---

横向驱动在管边形成速度剪切，卷起的 Kelvin–Helmholtz 涡能细化电流和速度梯度，也能交换内外物质。模拟中若外面更热，环内平均温度升高可以同时来自欧姆耗散和热环境混入。按每一帧亮度阈值重画环边界还会改变所平均的物质。

判别时并行保存固定体积、随初始环物质示踪的体积和观测亮度掩膜，分别看内能变化、穿界焓输运、压缩功和显式耗散。以初始等温内外区为对照，再做改变网格和扩散项的收敛试验。纯混合解释预期改变初始温差会显著改变表观增温。

若只有亮度掩膜升温，或示踪质量不守恒，不能声称湍动热化。针状体横波模拟也能形成闪现细丝，说明形态有简并性；两种结构环境不同，不互借耗散效率。
