# Baselines and metrics

Evaluate the probability product before optimizing a thresholded yes/no view.

## Required baselines (two-tier mandate)

### Tier 1 — Operational sanity floor
- **Climatology**: training-period event rate under the same target definition.
- **Persistence**: recent flare occurrence or the previous issued probability,
  computed only from information available at issue time.
- **Simple interpretable baseline**: McIntosh/region class, a small regularized
  logistic model, or another predeclared low-complexity model when its inputs
  exist.

### Tier 2 — Strong published / dataset SOTA reference (mandatory for ML/DL claims)
When proposing or claiming improvement for a machine-learning, deep-learning,
or multimodal model on a public benchmark dataset, **always retrieve and
benchmark against the dataset's published strong baselines under a matched
protocol**:
- **JW-FD_V2 (`arXiv:2608.19195`, `seed 3970`, $B_{\text{th}}=800\text{ G}$, 24 h)**:
  - $\ge$M1.0: Swin-B (TSS 0.6960, ROC-AUC 0.9178, PR-AUC 0.3758), ViT-B/16
    (TSS 0.6801, ROC-AUC 0.9159), ResNet-152 (TSS 0.6611, ROC-AUC 0.9127),
    29-feature SVM (TSS 0.6125, ROC-AUC 0.8757).
  - $\ge$M5.0: Swin-B (TSS 0.7690, ROC-AUC 0.9501); $\ge$X1.0: Swin-B (TSS
    0.8426, ROC-AUC 0.9575).
- **SWAN-SF / SHARP MVTS**: tuned GBDT/HGB + flare history and modern sequence
  Transformers (e.g., SolarFlareNet / GCTAF), verifying GOES 0.7 vs. GOES-R
  true-flux label consistency across SC24/SC25.
- **SuryaBench / full-disk multi-wavelength SDO**: ResNet/AlexNet and Surya 1.0
  LoRA (`arXiv:2508.14112`, full-disk M/X TSS ~0.436).

If you change the split protocol (e.g., chronological year-forward instead of
AR-disjoint `seed 3970`) or input fidelity (e.g., MP4-decoded JPEG instead of
600×600 PNG/FITS), you must either report an anchor run on the official split
**or** re-train at least one strong end-to-end vision/multimodal baseline (e.g.,
Swin-B / ViT-B/16 / tuned GBDT+history) on the custom split. **Beating only a
frozen tiny backbone linear probe (e.g., DeiT-Tiny + logistic regression) does
not justify claiming state-of-the-art or comprehensive superiority.**

Never calculate a test-set climatology and use it as the reference forecast.

## Probability verification

Report:

- Brier score and Brier skill score against a declared reference;
- log loss when probabilities are strictly bounded away from zero and one for
  numerical evaluation;
- reliability bins with forecast mean, observed frequency, and sample count;
- resolution or discrimination, using PR-AUC when rare-event ranking matters;
- uncertainty intervals using time- or region-blocked resampling.

Calibration must use a held-out training-era calibration set or nested
cross-validation. Do not calibrate on final test outcomes.

## Thresholded verification

At thresholds fixed without the final test set, report the contingency table
and at least:

- probability of detection (POD/recall);
- false alarm ratio (FAR);
- critical success index (CSI);
- true skill statistic (TSS);
- Heidke skill score (HSS), with its reference definition;
- precision when relevant to users.

Accuracy alone is invalid for qualification because non-events dominate,
especially for X-class targets.

## Slices

Where sample size permits, verify by target threshold, cycle phase, central
meridian distance, active-region/full-disk mode, instrument/product version,
and activity regime. Mark small slices as descriptive rather than conclusive.

## Qualification rule

No single metric qualifies a model. Require:

- improvement over declared simple baselines on frozen data;
- usable calibration at decision-relevant probability ranges;
- no catastrophic miss or false-alarm behavior hidden by an aggregate score;
- stable direction under predeclared sensitivity checks;
- an explicit valid range and failure state.
