---
id: kb_mechanism_magnetosphere_coupling_001
type: mechanism
title: 从 L1 南向磁场到磁层耦合与环电流响应
source_type: literature
source_ref: "T12 doi:10.1007/978-3-540-34578-7; P61 doi:10.1029/93ja02867; P62 doi:10.1029/ja080i031p04204; P63 doi:10.1029/2006ja012015; AMPS https://earth.esa.int/eogateway/documents/20142/1527249/SW-TN-BCSS-GS-0002_Ion_Cur_Model_Coeff_File_Description.pdf"
confidence: medium
status: canonical
valid_range: GSM 磁场与太阳风经验耦合；非确定性磁暴成因判定
related_ids: [kb_concept_geomagnetic_indices_001, kb_data_source_solar_wind_omni_001, kb_data_source_kp_dst_001, kb_experiment_paradigm_geomagnetic_response_001]
---

日侧重联的有效性与行星际磁场方向有关。速度、南向分量的强度与持续时间共同影响能量输入；地球被激波扫过不保证随后有持续南向场。鞘区与主体都应检查，背景高速流也能驱动扰动。

两个可区分的假设：同样的南向 Bz，风速更大时驱动更强；同样的速度和南向分量，横向场及钟角仍可能增加信息。取 GSM 的 Bs=max(0,−Bz)，对比 Bs、vBs 与 Newell 型 v^(4/3) B_T^(2/3) sin^(8/3)(θ/2)，其中 B_T=√(By²+Bz²)，θ=atan2(By,Bz) 归到 [0,2π)。B_T 为零时驱动置零，缺测不置零；先逐样点计算再聚合。该函数是经验耦合代理，不是绝对能量或预警时间。

Burton 型对照将动压订正的 Dst* 视为受注入与衰减共同控制的状态，dDst*/dt = Q − Dst*/τ；动压取决于密度与速度平方。系数需有版本依据或只在训练段估计，检验原始 Dst 前还原压力项。若加入钟角只改善 Kp、压力修正仅改善 Dst，应分目标报告，不声称一个函数普适。
