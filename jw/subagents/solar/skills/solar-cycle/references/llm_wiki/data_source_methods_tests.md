---
id: kb_data_source_methods_tests_001
type: data_source
title: "MPI-AMRVAC 的 Orszag–Tang 涡与 GEM 重联试题如何取证"
source_type: dataset_doc
source_ref: "methods301 https://amrvac.org/md_doc_2examples.html MHD tests：Orszag–Tang、GEM; methods302 https://amrvac.org/md_doc_2equations.html 3.2 MHD / div B source terms; methods101 arXiv:0804.0402v1 摘要、§II Basic Equations"
confidence: medium
status: canonical
valid_range: "MPI-AMRVAC 公开 MHD tests 与 3.2 方程说明；不是太阳事件档案"
related_ids: ["kb_concept_methods_ct_001", "kb_experiment_paradigm_methods_refinement_001", "kb_experiment_paradigm_methods_dissipation_001"]
---

例题入口在 amrvac/tests/mhd。可压缩 Orszag–Tang 涡用于比较多维激波相互作用和对称性；GEM 示例是电阻 MHD 重联，网页所示电阻参数 0.001 属于该设置。不能把它填成日冕的 SI 电阻率，也不能把网页动画当可逐格比较的数值真值。

复算前封存发行版、问题目录、参数文件、归一化长度与阿尔芬速度、压强和磁场约定、边界、细化判据、散度处理以及输出时刻。先用均匀网格给出密度、能量剖面和磁通，再把自适应结果守恒限制到共同网格；标出插值层和未输出时段，不用零填补。

跨代码比较先核对初始振幅和声速、归一化时间，分别比较对称破缺与重联磁通曲线。若只剩渲染图或缺少初值版本，限于定性检查，不发布收敛阶。
