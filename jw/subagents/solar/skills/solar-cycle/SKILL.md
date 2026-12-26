---
name: solar-cycle
description: 当 JW 研究太阳内部与日震、光球磁场、色球与日冕、射电和光谱诊断、观测仪器、数值模拟与反演，或活动周、solar dynamo、F10.7、极场前兆、跨周回测、代理漂移、耀斑、CME 到达、太阳风与 IMF、SEP 质子预警和地磁响应时使用。
---

# JW 太阳物理研究工具箱

先按[学科导航](references/llm_wiki/05_research/index.md)识别科学问题。观测量、仪器响应、反演量与机制解释分开陈述。联合研究分别检索物理、诊断和方法专题，核对数据版本与适用边界，再提出能区分解释的对照。不要把一般的磁图、光谱、振荡或仪器问题改写成预报。

## JW 使用边界

活动周预测任务的活动周编号、forecast origin、information set、proxy/measurement 语义与独立样本单位必须随工件传递。历史相关、样本外 prediction skill 和机制证据分别陈述；任何一层不足都应保留为科学结果。

### H2 极区前兆升级协议

当任务调用 H2 极区前兆时，使用 `jw.solar_forecast.h2_upgrade.run_h2_upgrade`
或等价的确定性入口。两半球绝对场强均值是可比性主模型；平方根变换、按目标峰值
离散度加权、较弱半球模型是预先固定的敏感性模型。不得依据同一滚动测试集事后挑选
主模型。周期 25 等尚未定稿的峰值只能写入 `provisional_check`，必须标记
`excluded_from_skill_gate=true`，不能进入历史 MAE、bootstrap 或模型选择。若改善区间
跨零，保持 `mixed_evidence`；没有登记的轴向偶极矩时，H3 仍为 `blocked_by_data`。

For an explicit GOES-threshold flare target with an issue time and prediction
window, also load the `solar-flare-forecasting` skill. Keep long-term
solar-cycle prediction and short-horizon flare probability contracts separate.

For Sun–Earth studies use [the event and clock guide](references/llm_wiki/45_sun_earth/index.md)
and the matching Wiki tasks. GOES proton flux is not a flare target. Do not
apply the cycle scripts below or issue an operational warning for these tasks.

## When to use

- Predicting solar cycle 26 strength or trend
- Testing polar-field precursor, Waldmeier effect, or Hale-cycle hypotheses
- Analyzing F10.7 vs sunspot-number relationship drift
- Building cycle-level features from SILSO or F10.7 data
- Running cross-cycle backtests or feature ablations
- Creating hypothesis cards and evidence scores for solar physics

## Quick workflow

### Research modes and contract boundaries

Use the smallest mode that matches the task:

- **Explore**: return grounded working notes, alternatives, uncertainty, or a
  blocker. No frozen artifact is required.
- **Checkpoint**: use the relevant contract tools when another stage needs a
  stable structured handoff. A failed checkpoint remains partial work.
- **Publish/execute**: freeze a plan or hypothesis only when a durable formal
  artifact was explicitly requested. Real experiments still use their auditable
  bind/inspect/validate/execute/verify/finalize boundary.

The commands below protect artifact and execution integrity, but they do not
force every specialist to run:

- `solar-planner`: may return a working plan in explore mode. Use the
  research-planner contract for a requested checkpoint or published plan.
- `solar-hypothesis` and `solar-evidence`: may return evidence-labelled draft
  hypotheses/reviews. For continuing work, update individual candidates in the
  mutable draft and recover that draft after interruptions; do not regenerate
  the entire portfolio for a local edit. Bind evidence and hard-check the
  current draft for a requested checkpoint; freeze only for explicit
  publication.
- `solar-experiment`: when actual execution is requested, bind the request,
  inspect registered inputs, validate the design, prepare/execute immutable
  attempts, verify results, and finalize. Embedded copies of unbound input data
  are invalid.
- `solar-knowledge` is read-only. Compare the existing claim and its range with
  frozen evidence; report what cannot be inferred, counterevidence and the next
  discriminating check. Treat `pending_evidence` as limits, not findings. Only
  an authorized parent records impacts or binds a new candidate focus; never
  bypass quote grounding with a generic proposal.
  If a gap, disagreement or counterexample changes the current decision,
  return the question to the parent. The parent can use `jw_lit_inquire` then
  `jw_lit_compare` for one in-scope check, local first, public academic terms
  only with this turn's network permission. No background follow-on task.

Parent agents accept honest draft, partial, checkpointed, published, and blocked
results. They must not describe a draft as published, repackage prose as an
execution artifact, or claim that an experiment ran without its real receipt.
After the same validation problem appears twice, stop automatic repair and return
the usable partial result plus the unresolved issue.

For literature distillation, the task owns `distill_focus`. Keep distinctive terms
from the research question and add source-language equivalents when necessary so
relevance can be audited. Single-source abstract candidates default to `low` and
cannot exceed `medium`; DOI presence never makes an entry canonical.

### Domain helper workflow

For exact historical cycle-extrema reproduction, do not infer boundaries or
reimplement the 13-month smoothing formula. Run the source-preserving helper
against SILSO's official smoothed product and official extrema table:

```bash
python /skills/solar-cycle/scripts/reproduce_silso_cycles.py \
    --cycles 21-24 \
    --output-dir ./artifacts/silso-cycle-reproduction
```

The helper keeps the downloaded source files and emits both the official and
recomputed results. If they differ, report both instead of selecting one
silently.

1. **Fetch data**
   ```bash
   python /skills/solar-cycle/scripts/fetch_data.py --output-dir ./data
   ```

2. **Build features**
   ```bash
   python /skills/solar-cycle/scripts/build_features.py \
       --sunspot ./data/SN_m_tot.csv \
       --f10.7 ./data/observed-solar-indices-*.txt \
       --output ./features/cycle_features.csv
   ```

3. **Run experiments**
   ```bash
   python /skills/solar-cycle/scripts/run_experiments.py \
       --features ./features/cycle_features.csv \
       --output-dir ./artifacts \
       --experiments baseline,backtest,ablation,polar_precursor,drift
   ```

4. **Plot**
   ```bash
   python /skills/solar-cycle/scripts/plot_cycle.py \
       --sunspot ./data/SN_m_tot.csv \
       --output ./artifacts/cycle_plot.png
   ```

## Key files

- `scripts/fetch_data.py` — download SILSO sunspot number and F10.7 data
- `scripts/reproduce_silso_cycles.py` — exact official-table versus smoothed-series cycle-extrema reproduction
- `scripts/build_features.py` — cycle-level and precursor feature engineering
- `scripts/analyze_polar_huairou_features.py` — Huairou product audit, coverage,
  within-epoch features, hemisphere pairs, and outlier diagnostics
- `scripts/run_experiments.py` — backtest, ablation, drift, precursor experiments
- `scripts/plot_cycle.py` — sunspot cycle and diagnostic visualizations
- `references/llm_wiki/` — canonical solar-cycle knowledge entries

## Domain constraints

- Sunspot number and F10.7 are **proxies**, not direct measurements of the internal magnetic field.
- Polar-field records are short; conclusions based on them must carry sample-size caveats.
- Correlation is not mechanism. Always separate statistical relationship from causal dynamo explanation.
- Never present a trend judgment as an official deterministic forecast.

## LLM Wiki

The built-in Wiki is a compact, versioned domain knowledge pack rather than a
raw-document RAG corpus. Before using individual entries:

1. Read `references/llm_wiki/00_core/scope_and_epistemic_rules.md` and
   `references/llm_wiki/00_core/core_mechanism_map.md`.
2. Resolve the current research task through
   `references/llm_wiki/_meta/manifest.yaml`.
3. Load the task bundle's module indexes and implemented canonical entries.
4. Carry every material entry id and its boundary conditions into downstream
   plans, hypotheses, reviews, and reports.

The versioned files under `references/llm_wiki/` provide built-in canonical
grounding. Dynamic findings, counterexamples, and failed-run experience remain
candidate research memory in the knowledge service until they pass the review
gate. Do not silently treat a runtime candidate as built-in canonical knowledge.

Each knowledge entry retains the project schema:
`id`, `type`, `title`, `content`, `source_type`, `source_ref`, `confidence`,
`status`, `valid_range`, `related_ids`, with provenance and version history
managed by the knowledge service where applicable.
