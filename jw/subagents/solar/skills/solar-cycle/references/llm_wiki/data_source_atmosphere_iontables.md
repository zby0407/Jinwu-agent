---
id: kb_data_source_atmosphere_iontables_001
type: data_source
title: Si IV 与 O IV：原子库更新不等于解了时变电离
source_type: dataset_doc
source_ref: "http://www.chiantidatabase.org/chianti_database_history.html Database History; doi:10.3847/0004-637X/817/1/46 （摘要）; doi:10.3847/1538-4357/aab556 （摘要）"
confidence: medium
status: canonical
valid_range: CHIANTI 11.0 系列与 IRIS 过渡区发射线
related_ids: ["kb_data_source_atmosphere_irisl2_001", "kb_mechanism_atmosphere_returnflow_001"]
---

CHIANTI 11.0 发布说明为包括氧和硅在内的元素加入进阶电离平衡模型，且当时说明限定实现端；11.0.1 与 11.0.2 的更新内容又不同。复算须写清数据库小版本、软件及语言、实际采用的电离表、丰度、电子密度单位和压力假设。仅安装新版不证明程序调用了该模型。

相同曝光内以校准后的积分线辐亮度求比，分别保存 Si IV 与 O IV 的不确定度、混线处理和弱线检出限。氧线未检出时不能将零代入分母。针对高密度耀斑核发展的跨离子比值关系带有特定压力与电离假设，不直接移植到静日喷流。

IRIS 对照研究中，时变模拟能重现某些平衡模型遗漏的强度相关性。建议沿同一温度密度史先换平衡表、再换时变解，比较比值随强度的回线。若版本变化已覆盖差异，不能单凭比值宣称非平衡电离。
