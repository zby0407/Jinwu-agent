---
id: kb_data_source_interior_ic_001
type: data_source
title: "HMI 连续谱是谱线重建代理：面积怎样随标度漂移"
source_type: dataset_doc
source_ref: "interior096 http://jsoc.stanford.edu/HMI/Continuum.html Algorithm；Limb Darkening removed; interior054 arXiv:1810.09358v2 摘要及临边校正段 doi:10.1051/0004-6361/201833441; interior059 arXiv:1705.02053v1 摘要 doi:10.3847/1538-4357/aa7052"
confidence: medium
status: canonical
valid_range: "Fe I 6173 Å 附近 Ic 系列；只比较匹配盘位和空间响应的相对强度"
related_ids: ["kb_concept_interior_anatomy_001", "kb_concept_interior_jurcak_001", "kb_experiment_paradigm_interior_decay_001"]
---

JSOC 将 hmi.Ic_45s 与 hmi.Ic_720s 列为连续谱强度，另有 hmi.Ic_noLimbDark_720s 及近实时版。六个线内采样经谱形假设给出强度代理，并非独立宽带白光照相。谱形变化时，亮度变化可能不全来自连续谱。

记录 CAMERA、T_REC、质量、空间尺度和是否已去临边昏暗。用同盘位非磁静区或拟合的静日径向曲线归一，保存分母与掩膜。剔除坏帧和离盘像元，不把空值设成全黑。按 WCS 把面积换算到太阳表面，报告投影修正前后值。

对同一斑逐日检查暗核面积与轨道相位、静日基准的共变。Schmassmann 等的 0.5 静日强度用于本影内边界研究，不是整个黑子的外缘阈值。换相机或去临边版本后重新定标。
