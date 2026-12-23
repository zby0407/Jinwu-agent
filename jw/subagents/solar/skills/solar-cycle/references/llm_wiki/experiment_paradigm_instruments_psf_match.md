---
id: kb_experiment_paradigm_instruments_psf_match_001
type: experiment_paradigm
title: "多仪器空间分辨率匹配：像素一致后为何仍有散射光？"
source_type: literature
source_ref: "instruments103（限摘要） doi:10.1017/CBO9780511564932.004 Modern Methods of Image Reconstruction，pp.75–122 章摘要; instruments117（限摘要） doi:10.3847/1538-4365/adbaed 期刊摘要；arXiv:2410.08967v2; instruments128（限摘要） doi:10.1364/JOSAA.471477 摘要，遮挡法; instruments110 https://aiapy.readthedocs.io/en/stable/preparing_data.html https://aiapy.readthedocs.io/en/stable/generated/gallery/replace_hot_pixels.html Preparing（0.12.1）步骤1–6与 Note；Re-spiking 例"
confidence: medium
status: canonical
valid_range: 有已知或可估点扩散函数的成像产品，AIA 为具体例；不假设地基视宁度恒定
related_ids: ["kb_data_source_instruments_aia_grid_001", "kb_experiment_paradigm_instruments_aia_spike_001", "kb_concept_instruments_hpc_geometry_001", "kb_experiment_paradigm_methods_registration_001"]
---

像元尺度（pixel size）不等于空间分辨率。点扩散函数 PSF 描述点源的空间响应；把两张图插值到相同像素间距并不会使响应相同。AIA 新 PSF 工作以强耀斑约束滤网衍射、以月掩暗区约束长程散射。亮核附近的暗环强度可能来自远处旁瓣，不能靠调显示范围判定。

建议以一次遮挡拟合或选择 PSF，另留其他遮挡几何与亮核验证。基线只重采样；第二组把两图降到共同有效分辨率。若近似线性平移不变且核归一，可让每幅各卷积对方的核，得到同一复合模糊，代价是牺牲细节。第三组在各自原网格做受控反卷积后再配准；AIA 要事先核查尖峰处理。

记录掩区内离边界不同距离的余光、亮核周围负值与振铃、足够大孔径的通量变化。排除饱和和未覆盖的核长尾。若结构只存在于特定迭代次数的重建，或不能预测留出遮挡，不能认定真实暗化；两个通带的物理差异即使同 PSF 也不会消失。
