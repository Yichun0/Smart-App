# SMART Patient App
# Medication safety: SMART on FHIR patient app

For patients who want to see warnings about their active prescriptions.

## Added
Medication cards with dose and frequency, FDA label wording on alcohol, food, drowsiness and sun, mentions of other listed medicines, and MedlinePlus links.

## Data
- Sandbox: SMART Health IT R4 (synthetic data only)
- FHIR: Patient, MedicationRequest, Medication, Condition, AllergyIntolerance, Immunization, Observation
- Outside FHIR: RxNav (ingredients), openFDA (labels). Only drug codes and names are sent.

## Secrets
Public client, so there is no client secret. fhirclient keeps tokens in sessionStorage. Never commit tokens or passwords, or show them in recordings.

## Limitations
- Keyword and name matching can miss warnings and drug-class interactions, or show sentences that do not apply.
- A label may be for a different product or form of the same drug.
- Only active prescriptions are checked; over-the-counter medicines may be missing.
- The summary bundle is not validated against the IPS profile.
- The health link uses a public demo server. Anyone with the link can open it. Use synthetic data only.

## Kill the Clipboard
"Create health link" encrypts the summary and makes a QR code, so a recipient can view it without the patient retyping it.
## Files

| File | Purpose |
| --- | --- |
| `index.html` | App home and OAuth redirect target. Shows an International Patient Summary and can create a SMART Health Link. |
| `launch.html` | Patient standalone launch. Calls `FHIR.oauth2.authorize()`. |
| `health.html` | Static hosting smoke check. |
| `.nojekyll` | Serves the files as-is on GitHub Pages. |
| `README.md` | Publishing instructions and how to sign in. |

## Publish and verify

1. Put these files, including `.nojekyll`, at the root of a GitHub project repository and push them to `main`.
2. In **Settings → Pages → Build and deployment**, select **Deploy from a branch**, then **main** and **/(root)**. Save.
3. After deployment, open `launch.html` and sign in as a patient. The app opens `index.html` and shows the summary sections. **Create health link** encrypts the summary, hosts it on the public [SHL demo API](https://api.vaxx.link), and shows a QR code you can scan right away.

| Page | Default GitHub Pages URL |
| --- | --- |
| App, after sign-in | `https://<owner>.github.io/<repo>/` |
| Health check | `https://<owner>.github.io/<repo>/health.html` |
| Patient sign-in | `https://<owner>.github.io/<repo>/launch.html` |

These URLs assume a project site with the default domain. A repository named `<owner>.github.io` publishes at `https://<owner>.github.io/`, with the file paths directly under that root. [GitHub Pages setup](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site)

## Patient sign-in

`launch.html` starts a standalone launch at the [SMART Health IT R4 sandbox](https://launch.smarthealthit.org/). The scope includes `patient/Patient.read` plus the summary resources (AllergyIntolerance, Condition, MedicationRequest, Immunization, Observation). The sandbox does not implement `Patient/$summary`, so `index.html` assembles the [International Patient Summary](https://hl7.org/fhir/uv/ips/) in the browser. **Create health link** encrypts that document and hosts it on the public [SHL demo API](https://api.vaxx.link), then builds a [SMART Health Link](https://hl7.org/fhir/uv/smart-health-cards-and-links/links-specification.html) you can scan in the [viewer](https://viewer.tcpdev.org/). [HL7 SMART App Launch](https://hl7.org/fhir/smart-app-launch/app-launch.html)
