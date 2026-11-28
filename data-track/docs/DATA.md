# Data provenance & cleaning

Source: Hugging Face `richardyoung/synthea-575k-patients` (MIT, fully synthetic Synthea output,
Massachusetts population). We never touch real patient data.

## Extraction (`etl/fetch_subset.py`)
Upstream files are huge (observations alone ~10 GB) but ordered by patient and split into row groups,
so we HTTP-range-read only the first groups: first 2,000 **living** patients (by encounter order), and
their conditions, medications, allergies, encounters, and observations. Only laboratory observations
plus BP/BMI/weight/height are kept. Result: ~35 MB of parquet in `data/raw/` (git-ignored; re-creatable).

## Cleaning (`etl/load_subset.py`)
| Step | Detail |
|---|---|
| Drop identifiers | SSN, driver's licence, passport, street address, lat/lon, income, healthcare expenses never enter the DB |
| Deceased | Excluded from the cohort |
| Names | Synthea numeric suffixes are meaningless for us, so **names are replaced** with deterministic Kenyan names (seeded by Synthea ID, so reloads are stable); a small pool deliberately creates natural same-name collisions for the "right patient" problem |
| Contact | Synthetic unique Kenyan mobile numbers (+254...), city/county from a Kenyan list, 30% prefer Kiswahili |
| Traceability | `patients.synthea_id` and `visits.synthea_encounter_id` keep the link to the source rows |
| Timeline | One constant shift so the newest encounter is ~yesterday; birthdates shift by the same amount so ages are unchanged. Relative ordering is untouched |
| Clinical summary | Active (no stop date) conditions/medications/allergies, "(disorder)" tags stripped, capped, stored as JSON on the patient (feeds RAG) |
| Visits | Real encounters from the last 3 years, <=8 per patient; class -> outpatient/inpatient/emergency; a clinic/doctor is assigned from the reason/conditions |
| Lab orders | **Derived from real lab observations**, one per (encounter, canonical test). 177 raw lab descriptions are mapped to ~18 catalog tests (CBC, HbA1c, lipid, U&E, LFT, urinalysis, glucose, ...). Historical orders are `collected` with plausible stage timestamps; the order's typed name is a random alias ("FBC", "Full Blood Count", ...) to exercise the alias resolver |

Result: **2,000 patients, ~13k visits, ~10k lab orders (~50k status-history rows).**

## What is synthesised (not from Synthea)
Names, phones, locations, language preference, lab stage timestamps, clinics/doctors, and everything in
`seed/demo.py` (stuck labs, camps, check-ins, bookings, slots). The clinical facts (diagnoses,
medications, allergies, which tests were run and when) are Synthea's.

## Known limitations
* Synthea is a US population: disease mix includes things that skew away from Kenyan epidemiology
  (e.g. no malaria/TB prevalence). Fine for workflow demos; not for any epidemiological claim.
* Some adults carry paediatric visit reasons ("Well child visit") because of the name/timeline remapping
  only touching identity, not encounter text.
* `result_flag` on labs is random (80/20 normal/abnormal), not derived from observation values.
