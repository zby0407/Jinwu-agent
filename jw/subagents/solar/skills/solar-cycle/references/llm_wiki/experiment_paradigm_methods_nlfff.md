---
id: kb_experiment_paradigm_methods_nlfff_001
type: experiment_paradigm
title: "AR 10978 的非线性无力场：输入像素变细与数值收敛为何不同"
source_type: literature
source_ref: "methods155 arXiv:1508.05455v1 摘要; methods110 arXiv:1303.6773v1 摘要、§1 Thomson 定理; methods314 https://www2.hao.ucar.edu/csac/csac-data/sp-data-description Brief description, Level 1、1.5、2、2.1"
confidence: medium
status: canonical
valid_range: "2007-12-13 Hinode/SP 单次扫描的分辨率实验；非跨活动区规律"
related_ids: ["kb_concept_methods_energy_001", "kb_data_source_methods_hinode_001", "kb_concept_methods_pinn_force_001", "kb_mechanism_magnetic_reconnection_001"]
---

DeRosa 等重采样同一扫描再用多种 NLFFF 方法，较细输入下自由能总体趋高，但相对磁螺度依分辨率和方法而异，边界调整也可超过标称误差。输入变细会加入原来没有的横场和电流结构，不是在同一边值问题上只减小网距。

做交叉设计：固定物理视场与底边信息带宽改变体网格；再固定求解网格改变输入平滑尺度。每组同法向边界求势场，记录边界各分量改动相对观测误差、体散度、力残差、能量与螺度参考场及计算体积。以共同可见环段盲评投影吻合。

若细网格只改善方程残差，却需更大幅度改动边界或使留出环失配，不能据此选择自由能最高的解。该实验与旧库 AR 10953 的极性及视场问题互补，二者不是同一次观测。
