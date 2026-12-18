# Module 40 — Active Regions and Flares

## Purpose

Provide the active-region and flare knowledge needed for bounded short-horizon
prediction and for interpreting magnetic activity without confusing
short-duration events with the long-term cycle state.

## Required knowledge families

- Active-region magnetic complexity and bipolar-region emergence.
- Flare definition and electromagnetic manifestation.
- Magnetic reconnection as an energy-release framework.
- GOES soft-X-ray flare classification and its measurement meaning.
- Flare occurrence rate across the solar cycle.
- Distinction among flare class, peak soft-X-ray flux, duration, fluence, and
  total released energy.
- Relationship and distinction among flares, CMEs, active regions, and cycle
  indicators.
- 2023–2026 academic SOTA landscape across tabular/SHARP ML, end-to-end vision
  backbones (ResNet/ViT/Swin on JW-FD_V2), multimodal/multi-wavelength
  spatiotemporal Transformers & SSMs, heliophysics foundation models (Surya),
  and domain MLLMs (JW-Flare, LLMFlareNet), together with protocol comparability
  boundaries.

## Questions this module must answer

1. What does a GOES flare class measure?
2. Why is one strong flare not evidence that the whole cycle is strong?
3. Which active-region properties are plausible mechanism inputs?
4. When can flare counts serve as a secondary cycle feature?
5. Which event-selection and instrument-coverage effects bias flare statistics?
6. What spatial unit, GOES threshold, issue time, and prediction window define
   a forecast instance?
7. How are unassigned or multi-region events handled without fabricating labels?

## Boundaries

- Flare class is not total energy.
- Flares and CMEs are related but neither implies the other in every event.
- Event catalogs have threshold, coverage, and classification changes.
- Flare information remains secondary for solar-cycle claims. It becomes
  first-class only when the `flare_forecast` task bundle is explicitly bound.
