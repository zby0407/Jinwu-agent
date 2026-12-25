---
id: kb_concept_methods_radiative_001
type: concept
title: "辐射 MHD 中的能量交换与观测谱合成不是同一求解"
source_type: literature
source_ref: "methods115 arXiv:1105.6306v1 摘要、§2 Basic equations; methods116 arXiv:1510.07581v1 摘要、§2 Bifrost；§4 FITS、表2（公开片段）; methods128 arXiv:2002.03623v2 摘要; methods204 https://press.princeton.edu/books/paperback/9780691163291/theory-of-stellar-atmospheres Hubeny & Mihalas ISBN 9780691163291 出版社简介，2014 出版/©2015"
confidence: medium
status: canonical
valid_range: "Bifrost 增强网络配置；不把代码可选模块当单次运行的已启用物理"
related_ids: ["kb_data_source_methods_cube_001", "kb_mechanism_methods_cooling_001", "kb_concept_methods_mg_prd_001"]
---

辐射磁流体计算要在每一步给能量方程提供净加热或冷却；合成观测则沿选定视线求波长分辨的出射强度，再交给仪器模型。前者算对体积积分，不保证后者算对线芯；后处理精细求谱也不会补回演化时漏掉的辐射反馈。

Carlsson 等的增强网络配置用四组不透明度及散射处理部分辐射转移，色球用非局域热动平衡（非 LTE）简化配方，并考虑光薄损失。这是该计算的配置记录，不是所有 Bifrost 立方的通用开关。代码论文还分别检验了等温散射大气和热传导。

复核 Mg II 谱偏差时先锁定同一快照，换转移近似看谱变多少；再锁定谱合成器，换演化时的能量闭合。只有第二组能检验反馈，且初始大气和驱动需可比。两组都改变时不能单独归责于加热。
