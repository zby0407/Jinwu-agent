# Leakage and splitting

Solar-flare forecast rows are not independent when they share an active region,
event, or overlapping observation window. Random row splitting can place nearly
identical samples on both sides of evaluation and inflate skill.

## Split hierarchy

Prefer the strictest design compatible with the question:

1. **Simulated operational time split**: train on observations available before
   the evaluation period; advance or expand the training window without seeing
   future labels.
2. **Temporal partitions plus active-region grouping**: keep each NOAA/HARP
   region within one model-selection partition when the study estimates
   transfer to unseen regions.
3. **Blocked event split**: keep all windows linked to one flare episode in the
   same partition.

State which generalization claim the split supports. An unseen-region study and
a next-day operational study are different estimands.

## Training-only operations

Perform these inside every training fold:

- missing-value imputation;
- normalization or standardization;
- class weighting, under-sampling, or over-sampling;
- feature selection and dimensionality reduction;
- hyperparameter selection;
- probability calibration;
- decision-threshold selection.

Never rebalance or duplicate the final test set. Always evaluate it at its
natural event rate.

## Prediction-window embargo

Training labels and predictor summaries must end before the next evaluation
issue time. Where overlapping windows could carry the same event across the
boundary, use an embargo at least as long as the relevant observation and
prediction overlap or keep the complete event group together.

## Audit fields

Retain `instance_id`, `issue_time`, `observation_start`,
`observation_end`, `prediction_start`, `prediction_end`, `region_id`,
`event_group_id`, `split`, and source snapshot identifiers.

## Full-disk replay

This bounded comparison is exploratory, not a live forecast or a blind-test
runner. Inspect original papers' tables and separate full-disk from single-region
results. Freeze inputs and dates before the first run. A previously inspected
period remains exploratory. Do not load annual files spanning a reserved period.

Stage one annual NCEI composite Flare Report CSV per year in `inputs/catalog/`
and one preselected `sci_xrsf-l2-avg1m_g*_yYYYY_v*.nc` in `inputs/xrs/`,
including 90 days of history. Keep original filenames, acquisition receipts
and the satellite-selection rule. Use the project's `solar` extra (NetCDF4).
From the task root with `$SKILL` set to this skill's path, for example:

```bash
python "$SKILL/scripts/run_full_disk_backtest.py" inputs work/replay \
  --dates 1996-01-01 2005-01-01 2011-01-01 2014-01-01 2020-01-09 \
  --lag-minutes 15 --pofd-cap 0.10
python "$SKILL/scripts/verify_full_disk_backtest.py" inputs work/replay
```

The dates delimit fit, logistic calibration, threshold selection, test and
exclusive label end. Each development split has a further 24 h embargo.
Only pre-cutoff XRS-B samples and events peaked before the cutoff are used
as predictors. Delay is assumed, not measured. The evaluation mask requires
≥90% good XRS-B minutes in the target window as a coverage proxy, not proof of
catalog completeness. Retain all predictions, mark unscored labels missing,
and disclose attrition and possible selection bias. Do not use future coverage
as a predictor or as a reason not to issue.

Compare persistence and training climatology against a fixed histogram gradient
booster using event history, eight flux summaries, and summaries plus 1,440
ordered log fluxes relative to the trailing minimum. This is not a foundation
model. `receipt.json` binds hashes, split counts, calibration bins and metrics.
`predictions.csv` contains threshold and test rows. Count episode starts after
more than 72 h without a same-level event, requiring all four prior forecasts
to be scorable. Report hits, hits with ≥12 h warning, median lead among hits
and realized false-alarm costs.

For independent recomputation, copy the verifier into `work/` and pass
`inputs`, `work/replay`, and `work/verify_full_disk_backtest.py` to
`critic_isolated_recalculate`. Run `python work/verify_full_disk_backtest.py
inputs work/replay` in that sandbox. The same standard-library verifier can
run as a Wiki probe with the two directories as inputs and arguments. It
checks source digests, catalog labels, persistence, nesting, thresholds and
scores; it does not retrain models or reconstruct NetCDF coverage. A probe
is not a second independent model review.

When authorized on a host with M3 project APIs, run the verifier with
`--record` from the bound run root after independent verification. This
records the raw-input → predictions → receipt chain and project ledger event.
Never run that write step inside the critic. Without M3 retain the local
receipt and report that project registration was not performed.
