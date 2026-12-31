---
name: solar-flare-forecasting
description: 当 JW 需要研究带明确 issue time 与 forecast window 的 GOES C/M/X 太阳耀斑概率预测、HMI/SHARP 特征、历史回测、稀有事件基线、calibration 或 forecast drift 时使用。
---

# 太阳耀斑预测

使用现有六个专业子 Agent 分工，不创建第七个预测 Agent，也不让单一角色静默完成整个研究闭环。太阳耀斑短期概率预测与太阳活动周振幅预测必须保持不同的目标、时间窗口和验证合同。

## Route work by role

- `solar-planner`: define the forecast task, required evidence, conditional
  route, evaluation rules, and stop conditions. Do not train or issue a forecast.
- `solar-data`: bind sources, construct event labels and predictor snapshots,
  preserve availability timestamps, and audit quality. Do not fit a model.
- `solar-hypothesis`: enter only for a mechanism question. Do not convert
  qualitative hypothesis confidence into a numerical flare probability.
- `solar-experiment`: execute one bounded benchmark, calibration, ablation, or
  simulated-real-time experiment from registered immutable inputs.
- `solar-evidence`: independently compare forecasts with declared baselines and
  audit calibration, discrimination, false alarms, misses, drift, and scope.
- `solar-knowledge`: curate reusable definitions, source semantics, paradigms,
  and verified findings. Never store a daily forecast as canonical knowledge.

## Follow the forecast workflow

For a user's uploaded 6-hourly M+ SHAP and AR table, check columns, time
coverage, label definitions and permitted sources before any acquisition.
Use `jw_flare_table_audit` to replay the fixed supplement rule. Use the
returned report for denominators, annual false alarms and the 48-hour budget
including unsettled alarms. An event catalog is required for distinct event
claims. Disclose missing data or a different protocol. Compare rankings only
on request. Do not infer upstream availability or training integrity.

For other historical full-disk 24 h C+/M+ work in Codex, the main agent should
first call `jw_flare_replay(action="inspect")`. Do not reinstall libraries or
download from scratch when a matching frozen snapshot is available. Use the
project interpreter reported by the runtime, not system Python. Address a
specialist by its returned agent ID, never a nickname.

- `diagnose` with `source="current"` verifies `inputs/` and `work/replay/`
  against raw data. A legacy `work/replay_inputs/` + `deliverables/xrs_ablation_*`
  is audit-only. No old workspace search. Use `source="baseline"` only when
  `reuse_authorized` and the selected parent fingerprint are both present.
- If the user wants reuse, the standalone instruction is `复用耀斑项目基线`.
  To authorize one extra contrast in that turn add `，授权一轮耀斑对照`.
  Only then call `contrast` once instead of `diagnose`. It reproduces the
  eight-statistic control before adding one same-level 24 h history flag.
  This is one test of persistence, not the preferred model by definition.
- For a separately registered research snapshot, add `，诊断耀斑研究版`
  to the reuse instruction, or `，授权一轮耀斑自主实验` for one optional
  intervention instead of the fixed contrast. Only use `jw_flare_replay`.
  When `investigation_authorized`, call `investigate` with `source="baseline"`.
  Compare error counts with their denominators, quiet/recent states, first
  warnings and yearly drift. Overlapping windows are not independent events.
  Propose competing explanations; choose one falsifiable test or stop.
  Only when `trial_authorized`, call `trial` once with `source="baseline"`,
  the returned `diagnosis_id`, one exact `option`, a public `hypothesis` and
  `rationale` citing numbers and the alternative. The runner freezes the plan,
  uses past development folds only, and tests against both the parent and a
  simpler control. Report failed gates and uncertainty. Do not promote the
  result or extend the budget. These periods are not a fresh holdout.
- For a literature-led swarm instead, use the distinct one-turn grant
  `复用耀斑项目基线，授权一轮耀斑并行研究` with an explicit model.
  Only when `swarm_authorized`, use `source="baseline"` throughout and call
  `survey` before `investigate`. The former searches public arXiv abstracts
  and includes curated excerpts. Distinguish live results from local sources;
  do not claim full-paper reproduction. Use at least two returned R identifiers
  in a research brief (argument `rationale`) for `brainstorm` with the current
  `diagnosis_id`. The three isolated same-model planners propose novel causal
  signals for different error slices. Inspect their proposals, then submit
  `swarm` once with both `diagnosis_id` and `panel_id`. Optional `designs`
  replaces all three proposals before training, never after. Keep all arms,
  failures, denominators and multiplicity-adjusted TSS intervals visible.
  Do not run other tools, fit extra models, or promote the best test score.
  If a planner timed out **before** any experiment was reserved, a new explicit
  grant may add `，续接未完成的并行提案`. Repeat the same workflow; it reuses
  only the immediately preceding thread's matching survey and finished drafts,
  checks the diagnosis again, and asks just the missing planners. Neither a
  model change nor a changed diagnostic or previous training permits resumption.
- `复用耀斑项目基线，授权一轮耀斑深度研究` is a separate opt-in for a
  methods-led study. It allows the same three experimental arms, isolated
  same-model planning and cross-critique, and verified project observations.
  Require `deep_authorized`. In `survey`, distinguish retrieved body passages
  from source-checked section notes and abstract-only discovery. Use methods,
  test populations and negative results to explain the inference gap. Never
  use a future flare peak ratio as a predictor. Check the project notebook
  before proposing any input/model combination. `investigate` describes the
  available observations and models. Keep unconstrained future research ideas
  separate from executable designs; never execute proposal text.
  After `brainstorm`, call `critique` with the current diagnosis and panel IDs.
  Address the objections by target in `rationale`, use the new panel ID and
  optionally submit revised designs in `swarm`. Both proposals and revisions
  are preserved. Explain the observed trade-off or lack of evidence, not a
  presumed cause. Examine coverage, matched signal-only and structure-only
  comparisons, ranking, probability error, paired alert changes and false
  alarms by year. Only parent and pooled comparisons are primary; ablations
  are descriptive. Historical magnetic previews are not training authority.
- `limited` means a pipeline check only. `blocked` means stop and explain;
  never change dates to find more positive test windows or rerun by hand.
  Use signed-off data only. A computed diagnostic is not independent review.
  Separate probability quality, alert cost and first-onset skill. Explain
  what matters to this question. The record is for checking details, not
  a format to reproduce in chat. Offer artifact links when useful.

For method-development work, use an inspected benchmark brief to compare input
information, target definitions, periods, splits, and metrics. Choose additional
data by information gained and acquisition cost. Let validation diagnostics
drive a hypothesis and a focused follow-up, retaining the result of each round.
Adapt the number of rounds to the evidence and budget. Follow the user's chosen
human review checkpoints for methodological decisions. A test period already
inspected during development supports exploratory analysis of later changes.

### 1. Bind the task before touching data

Read [forecast-task-contract.md](references/forecast-task-contract.md). Freeze
the spatial unit, target threshold, issue time, data cutoff, observation window,
prediction window, and output type. Run:

```bash
python scripts/validate_forecast_contract.py forecast_task.json
```

Stop if the target is only “flare risk,” if the issue time or prediction window
is missing, or if a supposedly live feature was available only after issue time.

For historical full-disk C1.0+/M1.0+ 24 h comparisons at 6 h cadence use
the [bounded replay](references/leakage-and-splitting.md#full-disk-replay).
Do not substitute a live SHARP tool or reuse thresholds chosen on test data.

### 2. Bind observations and labels

For event semantics, read
[goes-label-semantics.md](references/goes-label-semantics.md). For magnetic
predictors, read
[sharp-feature-semantics.md](references/sharp-feature-semantics.md).

Record source product, version or retrieval timestamp, physical quantity,
quality flags, data latency, identifier mapping, and content hash. Distinguish:

- no event observed inside valid coverage;
- missing or impaired observation;
- unavailable at issue time;
- outside the product's valid range.

Never zero-fill the last three states.

### 3. Construct a leakage-safe forecast table

Read [leakage-and-splitting.md](references/leakage-and-splitting.md). Build one
row per declared forecast instance. Keep labels and future-derived summaries out
of predictors. Fit imputation, normalization, sampling, feature selection,
calibration, and thresholds on training data only.

Run:

```bash
python scripts/validate_forecast_split.py forecast_rows.csv
```

For full-disk rows use `--full-disk --horizon-hours 24` and supply
`--availability-column` with the latest availability or simulated cutoff.
For other horizons use the contracted duration. Run the check; inspecting
its source is not validation. A nonzero exit blocks training.

Do not continue to scientific interpretation while group overlap, reverse time
order, or prediction-window contamination remains.

### 4. Benchmark before model expansion

Read [baselines-and-metrics.md](references/baselines-and-metrics.md). Always
include climatology and persistence; add a simple region-classification or
regularized linear baseline when the required inputs exist. Deep learning is a
candidate, never the default qualification baseline.

Probability forecasts require calibration and proper scores. Thresholded event
scores are secondary views at thresholds fixed without the test set.
Select thresholds on independent calibrated development probabilities after
enforcing P(M+) ≤ P(C+). Keep ties together. Report achieved POFD on both
development and evaluation data; disclose a breach rather than retuning.

When a pooled gain conflicts with first-event performance, diagnose ranking
separately from calibration and alarm policy. By year or activity state report
positive/negative counts, mean predicted and observed rates, AUC, POD, POFD
and FAR where defined. Check distinct event counts and advance warning at
comparable cost. Contrast threshold drift with missing precursor information:
change only the policy on frozen scores, or only the inputs under a common
protocol. A rolling policy must use matured past labels and a declared sparse
sample fallback. Keep exploratory policy comparisons out of blind evidence.
Rank the next experiment by what it can distinguish at the available cost.

### 5. Verify and report

Run:

```bash
python scripts/verify_probabilistic_forecast.py forecast_results.csv
```

For the paired replay use `verify_full_disk_backtest.py` instead. Have the
evidence role execute an independent verifier against raw inputs and forecasts,
not a summary alone. Report advance warning by episode as well as window scores.

Then read [forecast-reporting.md](references/forecast-reporting.md). Report the
base rate, baseline-relative skill, calibration, event/non-event tradeoff,
uncertainty, coverage, failure slices, and exact evaluation period. Separate a
research backtest, simulated-operational forecast, and live forecast.

## Use the LLM Wiki

Load the `flare_forecast` task bundle from the Solar-Cycle LLM Wiki. Treat Wiki
entries as definitions, source constraints, and experiment paradigms—not as
empirical proof that a model has skill. Bind real dataset receipts and verified
experiment artifacts for every performance claim.

## Hard stops

- No immutable input snapshot or source receipt.
- No explicit issue time, target threshold, or prediction window.
- Random row splitting of overlapping time windows.
- The same active region appears across model-selection and final-test groups
  without an explicitly justified chronological operational design.
- Test data influence preprocessing, sampling, thresholding, calibration, or
  model choice.
- Accuracy is the sole metric for an imbalanced target.
- Missing observation is encoded as “no flare.”
- A flare probability is presented as a CME, SEP, or geoeffective-impact
  probability.
- A candidate does not beat declared simple baselines or has materially
  unreliable probabilities but is described as operationally qualified.
