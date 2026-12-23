---
id: kb_experiment_paradigm_interior_zero_001
type: experiment_paradigm
title: "用 PIL 邻域磁通变化检验多普勒零点"
source_type: literature
source_ref: "interior040 arXiv:1201.2451v4 摘要 doi:10.1088/0004-637X/765/2/98; interior042 arXiv:0710.0546v1 式2–3、摘要; interior094 http://jsoc.stanford.edu/HMI/Dopplergrams.html Keywords；Status Notes"
confidence: medium
status: canonical
valid_range: "近盘心矢量三帧及中心同步速度图；局地理想感应近似"
related_ids: ["kb_mechanism_interior_cancel_001", "kb_mechanism_interior_transport_001", "kb_experiment_paradigm_interior_mixture_001"]
---

Welsch 等在 AR 11158 发现约 50–550 m/s 的零点偏移。这既不是通用校正常数，也不保证每条 PIL 的红移都来自下沉。光谱仪漂移和对流蓝移都会进入零点。

取相邻三帧法向磁图，在中帧确定 PIL 与法向，检查横场消歧是否跳变。在统一面积与时间单位下，比两侧有限差分磁通变化和沿 PIL 的横场法向分量乘视向速度的线积分，显式记外边界输运与速度正号。用部分线段拟合共同偏移，对照不改零点及 PIL 中位数法。

整条 PIL 或整日留出，报告有符号闭合残差、散布及其对轨道相位的依赖。若残差随掩膜翻号或非理想项显著，不能强迫闭合；若用同一消减事件求零点再验证它下沉，会形成循环论证。
