---
id: kb_concept_diagnostics_dem_kernel_001
type: concept
title: 从谱线到计数：贡献函数、有效面积与温度响应
source_type: literature
source_ref: "diagnostics211 doi:10.1088/0004-637X/807/2/143 Cheung 等 §II.1–2 式(1)–(2)、摘要; diagnostics218 doi:10.1007/s11207-013-0452-z Boerner 等 在线年；摘要、§2 式(3) EVE V2; diagnostics201 doi:10.1017/CBO9780511585968 Phillips、Feldman、Landi ch.5 pp.119–163 章摘要，DOI 后缀 .006; diagnostics205 https://www.chiantidatabase.org/cug.pdf v1.0 2024-06-02 §§3.1.1、7.16.2、7.17"
confidence: medium
status: canonical
valid_range: 光薄谱线与成像通道前向模型，温度、密度、丰度与标定版本已指定
related_ids: ["kb_concept_diagnostics_dem_measure_001", "kb_data_source_diagnostics_dem_aia_001", "kb_data_source_diagnostics_dem_atom_001", "kb_mechanism_diagnostics_image_thermal_001"]
---

“CHIANTI 给出的强度”不能直接和图上 DN 比。先由激发、衰变和离子分数等计算单位发射量的谱，列明丰度是否已乘、光子还是能量单位、每立体角还是全空间。单线贡献函数 G 把该线和等离子体联系起来；仪器的波长响应 R 把入射谱变成信号。把整段谱线与连续谱折过 R，才得到该通道的温度响应 K。

对曝光归一化的 AIA 像素，Cheung 等式(1)写作 y_i = ∫K_i(T) DEM_T(T)dT，y_i 单位 DN s⁻¹ pixel⁻¹，K_i 对电子平方柱量取 DN cm⁵ s⁻¹ pixel⁻¹。离散时可直接用每箱积分 EM 与箱内代表响应相乘；背景另加，饱和不是普通残差。

CHIANTI v11 手册 §7.17 的 GOFNT 例用 Fe XXIV 255.1 Å；多选返回所选贡献函数之和，默认能量单位，/PHOTONS 切到光子。以已标定实测谱折过 R 核对光度，再用合成谱和同一 R 检验原子模型。前者通过而后者失败，应先查缺线、丰度和电离态，不直接调整有效面积。全日积分验证也不保证单像元准确。
