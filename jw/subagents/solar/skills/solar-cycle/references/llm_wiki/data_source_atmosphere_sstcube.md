---
id: kb_data_source_atmosphere_sstcube_001
type: data_source
title: SSTRED 五维谱扫描：怎样避免将时间差读成红蓝不对称
source_type: dataset_doc
source_ref: "https://sst-vo.astro.su.se/browse/sst_sstred/q Details → SSTRED FITS dimensions; doi:10.1051/0004-6361/201731926 （摘要）; doi:10.1088/0004-637X/769/1/44 （摘要）"
confidence: medium
status: canonical
valid_range: SST VO 的 CRISP、CRISP2 或 CHROMIS 科学级 FITS
related_ids: ["kb_concept_atmosphere_fibril_001", "kb_concept_atmosphere_torsion_001"]
---

SST VO 说明的维度为两个空间轴、光谱、Stokes 和重复序列。先检查观测是否真含目标线、两翼和线心，Stokes 维长度为一时不默认有全偏振。保存产品标识、SSTRED 处理版本、轴表、相对或绝对强度单位、波长零点和逐扫描质量；读数组时以 FITS 头而非内存下标辨轴。

对迅速变动的 Hα 喷流，同一轮蓝翼与红翼可能不是同时取样。按实际调谐顺序重建时间，把同步模型先按扫描表抽样再比较翼差。若缺逐步时间，至少按完整扫描时长给时差范围，不能反推更短的扭转相位。

Ca II K 峰距比较须匹配透射曲线和视宁度；地基帧恢复不佳或局部形变区域作无效掩膜，不用时序插值制造相邻红蓝对。谱扫描不能自动充当等时矢量磁图。
