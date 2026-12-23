---
id: kb_concept_diagnostics_drift_harmonics_001
type: concept
title: 基频与二次谐波配对为何不能硬卡二比一
source_type: literature
source_ref: "diagnostics101 doi:10.1007/1-4020-2814-8 第15章 Interplanetary Radio Bursts §§2–3.1（pp.307–317）; diagnostics103 doi:10.1088/1674-4527/14/7/003 §§2.1.3、2.3、2.4.1–3、3.2、4.2、5.3–4; diagnostics112 doi:10.1093/mnras/stad325 §§4.2–4.5、5.2–5.4，图3、表1及讨论; diagnostics113 doi:10.3847/2041-8213/acf857 §§3–4、表1及结论第2–3点"
confidence: medium
status: canonical
valid_range: 具有可重复时间结构的等离子体辐射候选对；数值示例限 LOFAR 所选 III 类事件
related_ids: ["kb_mechanism_diagnostics_drift_beam_001", "kb_concept_diagnostics_drift_speed_001", "kb_mechanism_diagnostics_drift_scattering_001", "kb_concept_diagnostics_drift_split_001", "kb_experiment_paradigm_diagnostics_image_iv_001"]
---

在等离子体辐射解释中，郎缪尔波经散射等过程能产生接近局地等离子体频率的基频 F，两列郎缪尔波合并可产生接近两倍频率的二次谐波 H。二比一首先描述同一发射环境的对应信号；在同一接收时刻取两条带的频率相除，问的却是另一件事。

基频接近传播截止，群速度较低，又可能受散射延迟。若两支都向低频漂，较晚到达的 F 在此刻来自更早、更高频的发射段，所以同刻 H/F 可以偏小。Chen 等对一次 III 类暴取 F 的 30–35 MHz 段，零延迟互相关给出约 1.66；同时搜索时间偏移和频率缩放后，最优比约 1.99，F 晚约一秒。该例模拟不加小尺度散射时延迟偏短，不宜套用固定一秒校正。

建议画出整个相关面，在另一段细纹验证配对，另用错时片段估计偶合。若只有光滑平行脊线，平移与缩放可以互相补偿，须保留多解。近太阳观测也用形态和偏振辅助筛选，不能再用筛后样本证明所有暴都有同样特征。仅见单支时应并列两种密度解释。
