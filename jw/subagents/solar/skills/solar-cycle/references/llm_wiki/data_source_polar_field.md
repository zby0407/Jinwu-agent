---
id: kb_data_source_polar_field_001
type: data_source
title: 极区磁场观测数据：怀柔 SMFT 标定与 WSO、SDO/HMI 对照
source_type: dataset_doc
source_ref: "WSO http://wso.stanford.edu/Polar.html 与 Polar.gif; Sun et al. 2015 10.1088/0004-637X/798/2/114、arXiv:1410.8867 §2 p.2; Sun 2018 arXiv:1801.04265 §§1.1–1.2; NADC https://nadc.china-vo.org/res/r100776/ pp.1–5; https://fits.gsfc.nasa.gov/fits_standard.html 4.0 §§4.4,5.3,8–9; Su et al. 2024 10.3390/universe10080314 §2.1; 本库 validation_huairou_smft_polar_2020_2023.md"
confidence: high
status: canonical
valid_range: WSO 1976 起的孔径视向场、HMI 径向估计和怀柔分期核验；未校准不拼接
related_ids: [kb_concept_polar_field_observable_001, kb_mechanism_polar_precursor_001, kb_data_source_polar_proxy_001, kb_experiment_paradigm_polar_precursor_001, kb_data_source_huairou_smft_polar_2020_2023]
---

怀柔磁场数据能否构成活动周前兆，先看观测模式、极区覆盖与标定。先保存有符号的南北观测，再定合成规则；极区视向场、径向场、穿过极冠的磁通和全局轴向偶极矩不能乘一个常数互换。

## 先核怀柔磁图

- 按台站清单分开活动区、全日面与极区指向。核对 NADC 规范中的谱线、UT、观测时刻和指向；文件名中的历史活动区号不一定是 NOAA 区号，DATE 也可能是头创建时刻。不能据档案起止年推断每月都有两极观测。
- 按 FITS 4.0 查 BITPIX、NAXISn、无效值、BZERO/BSCALE 及 BUNIT。WCS 需 CTYPE、CRPIX、CRVAL、CDELT、旋转和投影，结合盘心、日缘、相机滚转及 B₀/P 角生成日面纬带。缺头时先用同期连续谱恢复几何并留出控制点验证。
- Su 等表 3 不是标定生效年表。核 Fe I 采样位置、偏振手性和串扰；仅在弱场线性近似适用时把 V/I 乘匹配的纵场系数。两平面顺序相反可使符号反转；仅有 CALIBRAT=10000、中心圆或无符号强度不能判反转。

## 参考序列怎样选

- WSO 每日测南北最靠极的 3′ 孔径，约从 55° 到极点，受 B₀ 与孔径取向影响。Polar.html 自 1976 年起每 10 日列一个居中 30 日可用日均，约每月更新。保留 N、S 原列和时间；Avg 不是普通南北算术均值。Nf、Sf、Avgf 是 20 nHz 低通列。Polar.gif 纵轴为 G，网页数字列未明标单位，入库前向台站核实比例，不直接按 G 读。2019-12-19 至 2020-02-05 停测警告涉及缺值或插值。
- 只按列日期截断仍会前视：整个中心窗结束且实际发布后才可用；滤波支撑区间不清时不用滤波列预报。连续窗口重叠，不提供独立样本。
- Sun 等（2015，§2）用 HMI 720 s 视向磁图，限中央经线两侧 45°、盘心距不超过 0.995 个日面半径。假定局地场径向才有 Br≈BLOS/μ，μ 为视线与局地法向夹角余弦；按投影还原后的面积加权。近边缘噪声也被放大，须报告 μ 下限、缺失面积和改变门限的结果；该文选择不是怀柔通用参数。
- HMI 极区订正综观图（Sun 2018 §1.2）可用前后两个参考时刻插值，75° 以上替换，62°–75° 混合，最新时段另有暂定估计。日更新图填补边界不同。记录产品与版本，区分实测、插值、外推；不能用未来订正图回证同日弱场。

## 怀柔 SMFT 与 SDO/HMI 互校

先对齐时间、视场、滚转、分辨率和有效像素，比较同一 LOS 量；按半球、季节和仪器年代拆分，留出整段同日样本查反号、零点、斜率和残差随 μ 的变化。再将 HMI 限制到怀柔实际观测日与孔径，与完整采样比较，区分采样偏差和标定误差。WSO 仅作较长尺度对照，不能代替共视像素。2020–2023 库内审计未通过手性、单位和固定纬带门槛；不把诊断代理当跨周实测。
