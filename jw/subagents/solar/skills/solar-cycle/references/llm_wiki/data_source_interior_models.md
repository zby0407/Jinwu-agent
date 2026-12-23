---
id: kb_data_source_interior_models_001
type: data_source
title: "Model S 是线性化参照，不是日震实测剖面"
source_type: dataset_doc
source_ref: "interior089 https://phys.au.dk/~jcd/solar_models/ 2018-02-16，Problem with Ledoux discriminant; interior002 arXiv:astro-ph/9905107v1 §2.1–2.2，式1及 SOLA 权衡项 doi:10.1046/j.1365-8711.1999.02785.x; interior005 arXiv:1902.10390v1 摘要"
confidence: medium
status: canonical
valid_range: "Aarhus Model S 下载页及 2018-02-16 更正；不泛指全部标准太阳模型"
related_ids: ["kb_concept_interior_sola_001", "kb_mechanism_interior_composition_001", "kb_mechanism_interior_overshoot_001"]
---

Model S 采用 OPAL 状态方程和不透明度，并计入氦、重元素沉降。简表含声速、密度、压力等；需重建结构核或分层判别量时按 GONG 格式说明核变量、网格方向、量纲及模型半径。这里的 GONG 是模型文件约定，不是地面台网测量。

作者记录原 l5bi.d.15c 的 Ledoux 判别量 var(15,.) 有异常，改供 fgong.l5bi.d.15。原模型未找回，作者说后者很可能用于 1996 年论文，不能写成两个文件逐位相同。

归档文件名、下载时刻、校验和、单位转换、配套本征函数和边界条件。若残差尖峰只出现在旧判别量列而声速、密度不支持，先归为版本风险；没有配对核就止于结构比较。
