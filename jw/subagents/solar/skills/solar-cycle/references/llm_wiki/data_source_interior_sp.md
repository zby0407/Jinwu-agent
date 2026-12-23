---
id: kb_data_source_interior_sp_001
type: data_source
title: "Hinode/SP 从偏振谱到消歧磁场：逐缝扫描的时间含义"
source_type: dataset_doc
source_ref: "interior090 https://www2.hao.ucar.edu/csac/csac-data/sp-data-description Level 1 / 1.5 / 2 / 2.1; interior091 https://www2.hao.ucar.edu/csac/csac-spectral-line-inversions MERLIN; interior078 Solar Magnetic Fields: Polarized Radiation Diagnostics 1994 Stenflo 第1版 pp.31–41,61–72 目录（仅导读）; interior043 arXiv:0708.0844v1 摘要 doi:10.1086/521726"
confidence: medium
status: canonical
valid_range: "HAO/CSAC SP Level 1、1.5、2、2.1；适合颗粒尺度演化复核"
related_ids: ["kb_mechanism_interior_cancel_001", "kb_experiment_paradigm_interior_mixture_001", "kb_mechanism_interior_dots_001", "kb_data_source_instruments_sot_levels_001", "kb_data_source_methods_hinode_001"]
---

Level 1 每个扫描步一个文件，含沿狭缝、波长维上的 I、Q、U、V。包名标起始 UT，遥测严重丢失可缺步。按实际缝位置与采样时刻重建覆盖；不能把整幅扫描图当作一个瞬间，或把空缝插成横场消失。

1.5 是快看，2 是 MERLIN 的 Milne–Eddington 反演，2.1 另做 ME0 消歧。后者 Bp 向西、Bt 向北、Br 向外；与采用向南 Bθ 的 HMI CEA 对照前必须变号。核对 BUNIT、填充与杂散光约定，不把场强直接当像元平均磁通密度。

追踪新生小环或消减时，回查线偏振和圆偏振原谱、噪声和扫描顺序。跨层梯度需另做分层反演；Level 2 的单组参数不提供随高度变化的速度剖面。
