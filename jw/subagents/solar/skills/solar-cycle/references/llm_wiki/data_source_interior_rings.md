---
id: kb_data_source_interior_rings_001
type: data_source
title: "环图法的水平流：从三维谱拟合到跟踪残差"
source_type: dataset_doc
source_ref: "interior098 arXiv:astro-ph/9809309 摘要；ApJ 512 (1999) 458 doi:10.1086/306765; interior085 http://jsoc.stanford.edu/HMI/Rings.html Sub Surface Flow Maps；Modules; interior023 arXiv:2206.00689v1 摘要 doi:10.1007/s11207-022-02034-0"
confidence: medium
status: canonical
valid_range: "MDI 经典方法与 HMI 环图分区；局地平面近似、跟踪参考已知"
related_ids: ["kb_mechanism_interior_shear_001", "kb_experiment_paradigm_interior_ringtest_001", "kb_concept_interior_convection_001"]
---

取一块随自转跟踪的多普勒序列，变换到两个水平波数与频率。定频切面呈环；水平流沿波矢方向的平流使相反传播方向频率偏移不同。Basu 等先拟合含平流项的谱峰，按波数和径阶得到两分量，再以 OLA 或 RLS 估计深度变化。

JSOC 的 hmi.rdVflows_fd15_frame 用 15° 片、跟踪 1/24 卡林顿转；hmi.rdVflows_fd30_frame 对应 30° 和 1/12 转。波谱拟合参数与深度反演表不能混作一个速度样本。

保存片中心、投影、覆盖、速度单位、跟踪角速率与正方向。先还原到同一参考系再比较；较大分区会同时改变水平平均和可拟合模，不能仅凭图面像素间距宣称更高分辨率。
