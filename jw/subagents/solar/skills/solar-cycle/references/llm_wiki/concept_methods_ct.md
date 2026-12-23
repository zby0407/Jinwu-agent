---
id: kb_concept_methods_ct_001
type: concept
title: "约束输运保持哪一种无散条件"
source_type: literature
source_ref: "methods101 arXiv:0804.0402v1 摘要、§II Basic Equations; methods102 arXiv:0712.2634v1 摘要; methods302 https://amrvac.org/md_doc_2equations.html 3.2 MHD / div B source terms"
confidence: medium
status: canonical
valid_range: "理想 MHD 的面磁通、边电场离散；不默认不同网格布局等价"
related_ids: ["kb_concept_methods_energy_001", "kb_data_source_methods_tests_001"]
---

约束输运（CT）沿面的边界用电场环量推进穿面磁通。对封闭单元求和，同一条边在相邻面上方向相反；共享同一个离散边电场才会抵消。保持的是初始离散散度，初值、边界或网格重映射注入的错误不会因此自动消失。

Athena 将 Godunov 面通量和边电场配套；三维非分裂格式还要处理重构中的多维项。MPI-AMRVAC 文档另列 Powell 型与仅在感应方程加相应项的 Janhunen 处理，不能只记一个“已清散”开关。

建议在斜向平移磁环时，同时保存原生面通量不平衡、单元中心插值后散度、环内磁能及跨细化界面的误差图。若仅后处理散度突增，先用原生算子重算；若原生无散但磁环变弱，仍须检验数值耗散。
