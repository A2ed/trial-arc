# Evidence Strength Rubric (v0)

Score range: **0–100**

## Weighted Components
1. **Design Quality (25%)**
   - Proper randomization details
   - Blinding adequacy
   - Attrition handling
2. **Statistical Robustness (25%)**
   - Primary endpoint clarity
   - Effect size and interval reporting
   - Sensitivity/consistency signals
3. **Population Applicability (20%)**
   - Match between trial population and intended use context
   - Inclusion/exclusion clarity
4. **Evidence Completeness (15%)**
   - Core fields present with strong citations
   - Low unresolved critical fields
5. **Transparency & Bias Signals (15%)**
   - Funding/conflict disclosure quality
   - Selective reporting risk signals

## Band Mapping
- **0–39:** Low
- **40–59:** Moderate
- **60–79:** High
- **80–100:** Very High

## Rules
- If citation coverage for key claims < 1.0, cap score band at **Moderate**.
- If primary endpoint is `uncertain` or `not_found`, cap score at **59**.
- If major bias flag is `unclear` across ≥2 core items, subtract 10 points.

## Output Requirements
For each score, emit:
- numeric score
- band
- 3–6 rationale bullets, each with citation
- explicit note of any confidence caps/penalties applied
