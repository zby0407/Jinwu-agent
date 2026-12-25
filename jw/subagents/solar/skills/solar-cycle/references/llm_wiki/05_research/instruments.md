# 观测与仪器：从观测计划追到科学量

## 从问题进入

| 研究问题 | 首读 | 决定能否继续的核验 |
|---|---|---|
| 怀柔全日面 Hα 能否跨年代连接？ | [光路与分期](../data_source_instruments_huairou_full_disk.md) | [标准化会不会消去真实暗结构](../experiment_paradigm_instruments_ha_standardization.md)；赣榆的 [SFMM](../data_source_instruments_sfmm_modes.md) 不按研制单位归为同一台镜 |
| 地基小尺度结构是真是假？ | [NVST 级别](../data_source_instruments_nvst_levels.md)、[斑点复原验证](../experiment_paradigm_instruments_speckle_validation.md) | [DKIST VBI 级别变更](../data_source_instruments_vbi_bursts.md)、[ViSP 专项警告](../data_source_instruments_visp_raster.md) |
| DKIST 计划提到 Fe XIII 就能取磁图吗？ | [XDXOZY 的三代记录](../data_source_instruments_dkist_dataset.md) | [Cryo-NIRSP 偏振案例](../data_source_instruments_cryonirsp_corona.md)与[模型正演检验](../experiment_paradigm_instruments_coronal_forward_test.md) |
| 羲和和夸父一号可取得什么？ | [HIS 模式及申请](../data_source_instruments_chase_access.md)、[ASO-S 门户](../data_source_instruments_asos_archive.md) | [FMG 分量](../data_source_instruments_fmg_ar.md)、[HXI 探测器](../data_source_instruments_hxi_detector.md)、[LST/SDI 级别与版次](../data_source_instruments_lst_sdi.md) |
| IRIS 的谱线变化来自太阳还是曝光与零点？ | [逐曝光重组](../data_source_instruments_iris_hdu.md)、[辐亮度](../data_source_instruments_iris_radiance.md) | [视向速度零点](../concept_instruments_iris_zero.md)、[Si IV 自吸收与响应](../concept_instruments_si_ratio.md) |
| 同一张高温图有几条独立约束？ | [AIA 处理次序](../data_source_instruments_aia_grid.md)、[EIS 响应依赖](../concept_instruments_eis_scale.md) | [XRT 第三滤片检验](../experiment_paradigm_instruments_xrt_ratio.md)、[DEM 留出验证](../experiment_paradigm_instruments_dem_test.md) |
| 两台仪器真在测同一个目标吗？ | [日面投影与深度](../concept_instruments_hpc_geometry.md)、[逐缝时钟](../concept_instruments_slit_clock.md) | [HIS 合成 NVST 翼像](../experiment_paradigm_instruments_ha_transfer.md)、[EIS/AIA 合成扫描](../experiment_paradigm_instruments_eis_register.md)、[三台联测](../experiment_paradigm_instruments_triple_raster.md) |

## 档案实查：有小时文件不等于有目标线

依据 [LASP V8 说明](https://lasp.colorado.edu/eve/data_access/eve_data/products/level2/EVE_L2_V8_README.pdf) 表 1–4、11–12 和 [MEGS-A 公告](https://lasp.colorado.edu/eve/2014/05/28/eve-megs-a-power-anomaly/)。从 [146 日](https://lasp.colorado.edu/eve/data_access/evewebdata/products/level2/2014/146/) 和 [147 日](https://lasp.colorado.edu/eve/data_access/evewebdata/products/level2/2014/147/) 取下列 V008 R01 的 EVL 文件。以下仅检查本地副本，环境为 Python 3.12、Astropy 8.0.1。`Fe IX` 在表内不止一项，故还要核中心波长和窗口。结果是**文件事实**，没有由此重新估计物理辐照度或硬件故障时刻。

```python
from pathlib import Path
import hashlib
import numpy as np
from astropy.io import fits

for stamp in ("2014146_00", "2014146_22", "2014146_23", "2014147_00"):
    path = Path(f"EVL_L2_{stamp}_008_01.fit.gz")
    with fits.open(path) as f:
        f.verify("exception")
        m, b, d = (f[k].data for k in ("LinesMeta", "BandsMeta", "LinesData"))
        i, = np.flatnonzero((m["NAME"] == "Fe IX") &
                            np.isclose(m["WAVE_CENTER"], 17.1073) &
                            np.isclose(m["WAVE_MIN"], 17.02) &
                            np.isclose(m["WAVE_MAX"], 17.24))
        j, = np.flatnonzero(b["NAME"] == "AIA_A171")
        gap = d["LINE_IRRADIANCE"][:, i] == -1
        zero = d["BAND_IRRADIANCE"][:, j] == 0
        print(stamp, len(d), np.count_nonzero(d["FLAGS"]), gap.sum(), zero.sum(),
              np.count_nonzero(gap != zero), hashlib.sha256(path.read_bytes()).hexdigest())
```

| 年积日_小时 | 行数 | 非零 FLAGS | 目标线 −1 | 模拟带 0 | 两掩膜不一致 | 压缩文件 SHA-256 |
|---|---:|---:|---:|---:|---:|---|
|2014146_00|360|0|0|0|0|9ecea5cc921cbafcf98f3300901d46d1722ec4778e5ad6f22e8e062d060f6bf7|
|2014146_22|360|0|0|0|0|03894e1443458b03d576d1737f2a0091176a7b57e4888874378da8cf957a6aeb|
|2014146_23|360|0|145|145|0|8c7adfe1af5fea73a3ca3d81b4ac459307c6b9edcc9038ed99ab383cee32ea81|
|2014147_00|360|0|360|360|0|2ce1acfb80f3e66fa545b38c048dca50cc25f34894f3e4ceae10a29cf98076c6|

不要把两列相同的缺测时段当作双仪器确认：这里的 `AIA_A171` 是从 MEGS 光谱推算的等效通带，不是 AIA 实拍图。首个 −1 之前的异常低点也不应自动算正常。见[失效日检验](../experiment_paradigm_instruments_eve_gap.md)与[跨仪器独立性](../experiment_paradigm_instruments_aia_eve.md)。

## 证据口径和维护

- 以 2026-12-23 查到的公开资料为界。6 本书只采用公开章摘要；84 项论文含 1 项仅核到预印本的 HXI-DLA2 v5（079），40 项到章节、44 项到摘要。20 项数据、规范和档案中 17 项到相关段落或样本、3 项读完整份文件或公告。`full` 不代表验证过其中全部结论；`section` 不表示通读，`abstract` 不支撑未在摘要出现的细节。多篇文献成组约束的问题和建议实验均为综合设计，不是原作者给出的新结果。
- 同书不同章节、同一指南的不同页、同批 EVE 小时文件和同文的期刊版与作者稿不重复计。068、085 以期刊 DOI 标识，图号章节按所列公开作者稿；024 合并两章。141 在基线日地卷 P11 仅为未采用题录，这里核了太阳图像坐标正文，计入本卷引用、跨卷书目并集只算一次。空年份表示无明确署年；滚动网站须复核当前勘误和实际文件。序号间隔不表示缺失记录。
- `canonical` 沿用既有内置知识的导入语义，约束范围见各页；不是对新观测结果的认证。未申请取回受限档案、未执行文中拟议的物理实验、未证明任意日期多仪器同场。涉及缺测、禁用产品、校准循环或争议时，应同时保留限制和可区分检验。不可据本卷签发预警。
