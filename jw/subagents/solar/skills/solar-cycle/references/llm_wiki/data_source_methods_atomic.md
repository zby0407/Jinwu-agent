---
id: kb_data_source_methods_atomic_001
type: data_source
title: "CHIANTI 数据库、离子丰度表和仪器有效面积怎样分别锁版"
source_type: dataset_doc
source_ref: "methods304 https://www.chiantidatabase.org/chianti_database_history.html 2020-11 v10.0；2022-06 v10.0.2; methods124 arXiv:2011.05211v2 摘要; methods125 arXiv:1307.8045v1 摘要"
confidence: medium
status: canonical
valid_range: "CHIANTI 10.0 与 10.0.2 的公开变更记录；光薄合成"
related_ids: ["kb_concept_methods_aia_001", "kb_experiment_paradigm_methods_silicon_001", "kb_concept_methods_dem_001", "kb_data_source_diagnostics_dem_atom_001"]
---

CHIANTI 给出原子跃迁与碰撞等资料，不是望远镜响应。10.0 更新多个等电子序列、Fe VII 模型及部分 Fe X–XII 能级；10.0.2 的发布说明说新增 em 目录中的发射量分布而未改原子数据。补丁号不同不必然意味着谱线原子率改变。

建议为每个合成谱保存数据库包、调用软件版本、离子平衡或时变分数、元素丰度、电子分布、密度与温度网格、谱辐亮度单位。另存通道有效面积、时期、校准表和光子与能量单位的换算。缺线与该温区发射近零分码。

固定同一等温发射量先比较逐离子贡献，再卷积同一有效面积；随后仅换仪器表。若只在更换示例发射量后出现差别，不应写成原子数据修正。数据库升版也不能代替对非平衡假设的检验。
