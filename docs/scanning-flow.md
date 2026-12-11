# Scanning flow: how it works, porting and model training

This guide is for developers who work on the form-scanning flow or move it from this proof of
concept into a production Node/TypeScript app. It covers which part runs where, which file does
what, what each stage does, the models, how to check accuracy, how to port, and how to train the
reading model: on generated data now, and every week on real data after release.

It describes the code on `main`. Paths that start with `frontend/` are in the React app; all other
paths are relative to `backend-node/`.

## Contents

1. [Overview](#1-overview)
   - [1.1 The two flows](#11-the-two-flows)
   - [1.2 Where each part runs: frontend and backend](#12-where-each-part-runs-frontend-and-backend)
   - [1.3 API calls between them](#13-api-calls-between-them)
2. [Code map: which file does what](#2-code-map-which-file-does-what)
3. [Building a template from a blank form](#3-building-a-template-from-a-blank-form)
4. [Reading a filled form](#4-reading-a-filled-form)
   - [4.1 What the progress bar shows](#41-what-the-progress-bar-shows)
5. [Models](#5-models)
   - [5.1 Which model reads a field](#51-which-model-reads-a-field)
   - [5.2 How the main model reads a field](#52-how-the-main-model-reads-a-field)
   - [5.3 Getting the model files](#53-getting-the-model-files)
6. [Settings and dependencies](#6-settings-and-dependencies)
7. [Data contract](#7-data-contract)
8. [Checking accuracy](#8-checking-accuracy)
9. [Training the reading model](#9-training-the-reading-model)
10. [Porting to production](#10-porting-to-production)
    - [10.1 What to port and what to replace](#101-what-to-port-and-what-to-replace)
    - [10.2 Porting checklist](#102-porting-checklist)
11. [Known limits](#11-known-limits)

---

## 1. Overview

### 1.1 The two flows

| Flow | Who runs it | How often | Entry point |
|---|---|---|---|
| **Build a template** from a blank form | Staff setting up a new form type | Once per form version | `buildTemplateDraft` in `src/flows/formProcessing.ts` |
| **Read a filled form** against its template | Every scanned submission | Every form | `prepareExtraction` / `extractFormValues` in the same file |

Both flows are plain async functions. Their dependencies (template store, readers, field aligner)
are passed in, so they do not depend on Fastify. The HTTP layer in `src/api/` is a thin wrapper
and is the part you replace.

All image work and every model run on the CPU in the backend: OpenCV (WebAssembly) for image work
and ONNX models for reading. The one exception is the optional comb model, which the backend calls
on a local oMLX server when `OCR_COMB_OMLX_*` is set (see [section 5](#5-models)).

### 1.2 Where each part runs: frontend and backend

**The backend does all the work; the frontend is the user interface.** The backend (Fastify,
`backend-node/`) loads files, finds field boxes, straightens and lines up scans, erases the form's
print, crops each field and runs every model. The frontend (React, `frontend/`) uploads files, lets
staff review and fix templates, and shows the results as they arrive. It loads no model and does no
image processing.

This split is deliberate:

- **One place to change a model.** After release the reading model is retrained every week
  ([9.3](#93-after-release-weekly-training-on-real-data)). Replacing one file on the server
  updates every user at once.
- **Crops match what was scored.** Erasing and cropping were tuned together with the models
  against `score-reading`. Making the crops somewhere else risks small differences that lower
  accuracy.
- **Same speed for everyone.** Reading doesn't depend on each user's laptop.

| Part | Frontend | Backend |
|---|---|---|
| Upload a blank form or a scan | Drop zone sends the file (`frontend/src/components/FileDropzone.tsx`) | Renders PDF pages and decodes images (`src/pages/page.ts`) |
| Find field boxes and read labels | — | `src/templates/fieldDetection.ts`, `staffOnlySections.ts`, `fieldLabels.ts`, `fieldSuggestions.ts` |
| Review and fix a template | Template editor: boxes, keys, types, options and formats; checks keys and labels before saving (`frontend/src/features/templates/*`) | Validates the template with zod and stores it (`src/templates/templateStore.ts`) |
| Straighten, match pages, line up | — | `src/pages/*`; `src/fields/fieldAlignment.ts` |
| Erase the form's print and crop each field | — | `src/fields/ink.ts` |
| Run the models | — | `src/boxChecks/*` (model 1), `src/reading/*` (models 2–4); comb fields on the local oMLX server ([section 5](#5-models)) |
| Format checks and field status | Shows the status and any format problem | `src/formats/fieldFormats.ts`, `commonFormats.ts`; `src/flows/formProcessing.ts` |
| Progress bar | Draws the 7 steps (`frontend/src/features/extraction/ExtractionStepBar.tsx`, `workflowStages.ts`) | Sends a `step` event as each step starts |
| Results and review | Page preview with boxes, values panel, model and debug views. A reviewer can edit values; edits stay in the page and are not saved yet (`frontend/src/features/extraction/*`) | Sends each field as soon as it is read |
| Health banner | Warns when the reading model can't load (`frontend/src/components/HealthBanner.tsx`) | `src/api/health.ts` |

### 1.3 API calls between them

The frontend makes every call through `frontend/src/api/formScannerApi.ts` and checks each answer
with the zod schemas in `frontend/src/api/schemas.ts`. The routes are in `src/api/`.

| Route | Frontend function | What it does |
|---|---|---|
| `POST /api/templates/drafts` | `createTemplateDraft` | Uploads a blank form; returns a draft with the detected fields |
| `GET /api/templates/drafts/:draftId/pages/:pageIndex/image` | `getDraftImageUrl` | A draft's normalised page (PNG) |
| `POST /api/templates` | `createTemplate` | Saves a reviewed draft as a template |
| `GET /api/templates` | `listTemplates` | Lists templates |
| `GET /api/templates/:templateId` | `getTemplate` | One template |
| `PUT /api/templates/:templateId` | `updateTemplate` | Saves changes to a template |
| `DELETE /api/templates/:templateId` | `deleteTemplate` | Deletes a template |
| `GET /api/templates/:templateId/pages/:pageIndex/image` | `getTemplateImageUrl` | A template's blank page (PNG) |
| `POST /api/extractions/stream` | `streamFormExtraction` | Uploads a scan with its `templateId`; answers with an NDJSON stream of events ([4.1](#41-what-the-progress-bar-shows)) |
| `POST /api/extractions` | not used by the frontend | The same reading, answered as one JSON result at the end |
| `GET /api/health` | `getHealth` | Whether the main reading model loads |

## 2. Code map: which file does what

The backend's `src/` has one folder per stage of the flow. Tests sit next to each file as
`*.test.ts` / `*.test.tsx`.

| Folder | Stage |
|---|---|
| `src/app/` | Start-up and settings |
| `src/api/` | HTTP routes |
| `src/flows/` | The two flows, which call every stage below |
| `src/templates/` | Building a template from a blank form |
| `src/pages/` | Whole pages: load, straighten, match, line up |
| `src/fields/` | One field at a time: refit, erase, crop, ink checks, comb test, ruled lines |
| `src/boxChecks/` | Model 1, the box classifier |
| `src/reading/` | Models 2–4: reading the value |
| `src/formats/` | Format checks |
| `src/scoring/` | Accuracy scoring |
| `src/shared/` | Types, errors and helpers used everywhere |
| `src/test/` | Test helpers: fakes, sample forms and formats, a test app, test workers |

**`src/app/`: start-up and settings**

| File | Handles |
|---|---|
| `server.ts` | Starts the server; warms up the models and the field-alignment workers |
| `app.ts` | Builds the Fastify app and registers the routes |
| `config.ts` | Settings from the `OCR_*` environment variables ([section 6](#6-settings-and-dependencies)) |
| `integration.integration.test.ts` | End-to-end test of the app (`npm run test:integration`) |

**`src/api/`: HTTP layer**

| File | Handles |
|---|---|
| `dependencies.ts` | Wires the models, readers, field aligner and detector together |
| `templates.ts` | Template routes |
| `extractions.ts` | Extraction routes and the event stream |
| `eventStream.ts` | Writes NDJSON events |
| `requests.ts` | Reads uploads and checks request data |
| `health.ts` | Health route |

**`src/flows/`: the two flows**

| File | Handles |
|---|---|
| `formProcessing.ts` | `buildTemplateDraft`, `prepareExtraction` / `readFields`, and each field's status |

**`src/templates/`: building a template**

| File | Handles |
|---|---|
| `fieldDetection.ts` | Finds field boxes on a blank form (OpenCV rules) |
| `staffOnlySections.ts` | Leaves out "For Bank Use Only" sections |
| `fieldLabels.ts` | Reads each field's printed label |
| `fieldSuggestions.ts` | Suggests key, type, options and common format from the label |
| `displayWidth.ts` | Text width for the detection rules (Chinese characters count double) |
| `templateStore.ts` | Templates and blank pages on disk |

**`src/pages/`: whole pages**

| File | Handles |
|---|---|
| `page.ts` | Loads pages (mupdf, sharp), normalises width, encodes images |
| `deskew.ts` | Straightens a page |
| `pageMarks.ts` | Reads the page-number squares |
| `pagePairing.ts` | Pairs scan pages with template pages |
| `alignment.ts` | Lines a page up with its blank page (ORB + homography) |

**`src/fields/`: one field at a time**

| File | Handles |
|---|---|
| `fieldAlignment.ts`, `fieldAlignmentPool.ts`, `fieldAlignmentWorker.ts`, `fieldAlignmentMessages.ts` | Refits each field on its own (ECC), on worker threads |
| `ink.ts` | Print masks, erasing the form's print, "writing left?" and tick-box ink |
| `strikeThrough.ts` | Finds a line through the writing |
| `combCells.ts` | Decides whether a field is a comb (one box per character) |
| `writingLines.ts` | Rows between the blank form's ruled lines |
| `writingBox.ts` | Cuts a crop to its writing, with the same rule as the training data |

**`src/boxChecks/`: model 1**

| File | Handles |
|---|---|
| `boxChecks.ts` | Runs the box classifier on the lined-up pages |
| `boxClassifier.ts`, `boxClassifierModel.ts` | The box classifier and loading its model |
| `boxClassifierInput.ts` | Prepares crops for the box classifier |

**`src/reading/`: models 2–4**

| File | Handles |
|---|---|
| `fieldReaders.ts` | Picks the model for each field; falls back when the comb model doesn't answer |
| `paddleModel.ts` | Loads ONNX sessions |
| `paddleRecognition.ts` | Model 3, the main reading model |
| `paddleDetection.ts`, `textLines.ts` | Model 2, text detection, and grouping its regions into lines |
| `omlxRecognition.ts` | Model 4, the comb model on oMLX |
| `allowedCharacters.ts` | The characters each field type and format allows |
| `textNormalisation.ts` | Tidies read text |
| `modelWarmUp.ts` | Loads the models at startup |
| `types.ts` | Reader types |

**`src/formats/`: format checks**

| File | Handles |
|---|---|
| `fieldFormats.ts` | Checks a value against its format |
| `commonFormats.ts` | The built-in common formats |
| `legacyFormats.ts` | Upgrades formats in templates saved before form formats |
| `patternMask.ts` | Pattern masks such as `AA999999` |

**`src/scoring/`: accuracy scoring**

| File | Handles |
|---|---|
| `evaluation.ts` | Detection scoring for `score-detection` |
| `readingEvaluation.ts` | Reading scoring for `score-reading` |

**`src/shared/`: used everywhere**

| File | Handles |
|---|---|
| `schemas.ts` | Shared types and the zod schemas for everything that crosses a boundary |
| `errors.ts` | `AppError` classes, each with an HTTP status and code |
| `openCv.ts` | Loads OpenCV |
| `raster.ts` | The image type and helpers |
| `components.ts` | Connected regions of pixels |
| `boundingBox.ts`, `timing.ts`, `concurrency.ts`, `ordering.ts`, `rounding.ts` | Small helpers: boxes, timers, concurrency, ordering, rounding |

**Backend: scripts** (`scripts/`)

| File | Handles |
|---|---|
| `scoreReading.ts`, `scoreDetection.ts`, `scoring.ts` | `npm run score-reading` and `npm run score-detection` |
| `readingSet.ts` | Loads a reading set's answer files |
| `exportGoldenCrops.ts`, `goldenSet.ts` | `npm run export-golden-crops`: records the crops the reader is given |
| `importFillerBatch.ts`, `fillerBatch.ts` | Turns a batch from the POC's form filler into reading-set answer files |
| `makeSampleForms.ts`, `fonts.ts`, `seededRandom.ts` | Generates a sample blank form and filled copies for trying the app |

**Frontend** (`frontend/src/`)

| File or folder | Handles |
|---|---|
| `main.tsx`, `App.tsx` | Starts the app and picks the page |
| `routing/*` | Hash routes |
| `api/formScannerApi.ts`, `client.ts`, `schemas.ts` | Every call to the backend, and checks of its answers |
| `hooks/useTemplateQueries.ts` | Templates through TanStack Query |
| `hooks/useStreamedExtraction.ts` | Reads the extraction stream and keeps the values read so far |
| `hooks/useHealthStatus.ts` | Health check |
| `features/templates/TemplateListPage.tsx`, `TemplateListRow.tsx` | The list of templates |
| `features/templates/TemplateEditorPage.tsx`, `TemplateEditor.tsx`, `TemplateEditorToolbar.tsx`, `EditableFieldBox.tsx`, `TemplatePreview.tsx`, `boxGeometry.ts` | Uploading a blank form and editing its boxes on the page |
| `features/templates/FieldEditorPanel.tsx`, `FieldEditorRow.tsx`, `useFieldEditor.ts`, `ChoiceOptionsEditor.tsx`, `BoxDimensionInput.tsx` | Each field's key, label, type, options and size |
| `features/templates/FieldFormatEditor.tsx`, `FixedFormatOptions.tsx`, `FollowsChoiceOptions.tsx`, `OptionFormatEditor.tsx`, `formatSelectValue.ts` | Choosing a field's format |
| `features/templates/FormFormatsEditor.tsx`, `FormFormatRow.tsx`, `FormFormatRuleEditor.tsx`, `PatternInput.tsx`, `DigitLengthsEditor.tsx`, `DigitLengthInput.tsx`, `DateWindowEditor.tsx`, `formFormats.ts` | The form's own named formats |
| `features/templates/templateValidation.ts`, `TemplateErrorSummary.tsx` | Checks a template before saving and lists its errors |
| `features/extraction/ExtractPage.tsx` | Choosing a template and uploading a scan |
| `features/extraction/ExtractionStepBar.tsx`, `workflowStages.ts` | The progress bar |
| `features/extraction/ExtractionResultView.tsx`, `ResultFieldBox.tsx`, `PreviewViewToggles.tsx`, `extractionView.ts` | The page preview with field boxes |
| `features/extraction/ExtractedValuesPanel.tsx`, `ExtractedFieldRow.tsx`, `PendingFieldRow.tsx`, `ExtractionSummary.tsx` | The values, their status, and editing them |
| `features/extraction/FieldValueRead.tsx`, `ModelBadge.tsx` | Which model read a value |
| `features/extraction/BoxCheckTable.tsx`, `BoxCheckSummary.tsx`, `WritingLinesPreview.tsx`, `WritingLinesTable.tsx`, `StraighteningComparison.tsx`, `JsonPanel.tsx` | Debug views: box checks, line detection, straightening, raw JSON |
| `components/*` | Shared pieces: drop zone, page canvas, health banner, status badge, page switcher, header |
| `i18n/*`, `locales/*` | Translations |
| `utils/*` | Date, duration and page helpers |

## 3. Building a template from a blank form

```
FRONTEND  staff drop a blank form (PDF or image)   frontend/src/features/templates/TemplateEditorPage.tsx
            → POST /api/templates/drafts
BACKEND   → load pages                      src/pages/page.ts          loadPageImages
          → normalise width + deskew        src/pages/page.ts, deskew.ts
          → detect field boxes              src/templates/fieldDetection.ts  openCvFieldDetector, refineDetectedSlots
          → drop staff-only sections        src/templates/staffOnlySections.ts
          → read printed labels             src/templates/fieldLabels.ts     (model 3 reads the print)
          → suggest key, type, options      src/templates/fieldSuggestions.ts
          → draft returned
FRONTEND  → staff review and fix boxes, names, types and formats in the editor
            frontend/src/features/templates/TemplateEditor.tsx, FieldEditorPanel.tsx
            → POST /api/templates
BACKEND   → template validated and saved    src/templates/templateStore.ts
```

- **Field detection** uses fixed OpenCV rules: underlines, table cells, tick boxes, and blank space
  beside a `label:`. The same rules serve every form. When a new form detects badly, the rules are
  tuned and re-scored against every saved template (`npm run score-detection`). A change is kept
  only if no template gets worse.
- **Staff-only sections** are left out: any box headed "For Bank Use Only" or "For Internal Use
  Only" (`STAFF_ONLY_HEADING_PATTERN`).
- **Labels** are read with the same Paddle model that reads handwriting. Keys are camelCase
  (`姓名 Full Name` → `fullName`). Types are guessed from words in the label (`DATE_KEYWORDS`,
  `SIGNATURE_KEYWORDS`, `NUMBER_KEYWORDS`). A common format is pre-selected from the label too
  (`COMMON_FORMAT_KEYWORDS`: email, passport → ID number, HKID, eMPF, mobile/phone → HK phone,
  銀行編號 / bank code → bank number, 分行號碼 / branch code → branch number, English and Chinese
  name), only when it suits the guessed type. English "bank no." is not a keyword: account number
  labels often say "(Exclude Bank No. and Branch No.)".
- Detection is a starting point. **A person must review every template** in the editor: fix boxes,
  names and types, and set formats. The saved template is the source of truth for that form.
- **Two kinds of format.** A field's `format` is one of:
  - a **common format** (`{ kind: 'common', name }`): built in and the same on every form. These
    are the rules of the online forms, matched against the whole value: `digitsOnly` (any length),
    `bankNo` and `branchNo` (exactly 3 digits each), `hkid` (with check digit),
    `idNumber`, `empfId`, `empfIdEmployer`, `empfIdMember`, `accountNumber`, `email`,
    `hkPhoneNumber`, `cnPhoneNumber`, `phoneNumber`, `referenceNumber`, `chineseName`,
    `englishName`, `awdId`, `isceeNo` (`formats/commonFormats.ts`).
  - a **form format** (`{ kind: 'form', formFormatId }`): a named rule in the template's own
    `formats`, shared by every field that uses it. A rule is a `pattern` mask (9 = digit, A = letter,
    any other character as written, such as `AA999999`), `digits` with optional lengths, or a
    `dateWindow` (`maxAgeMonths`, `allowsFutureDates`) for date fields.
  - a format that **follows a tick box**, giving a common or form format per option.
- A template stores **the normalised blank pages** (1654 px wide, deskewed) next to its JSON.
  Extraction lines every scan up against those images, so store them as they are; do not keep
  the original upload in their place.

## 4. Reading a filled form

The frontend sends the scan and shows events as they arrive. Every step in the Backend box runs on
the server.

```mermaid
flowchart TD
  subgraph FE1[Frontend]
    A[Choose template, drop scan<br/>ExtractPage.tsx]
  end
  subgraph BE[Backend]
    subgraph S1[Step 1: Upload]
      B[Load pages<br/>page.ts]
    end
    subgraph S2[Step 2: Straighten]
      C[Normalise to 1654 px + deskew<br/>page.ts, deskew.ts]
    end
    subgraph S3[Step 3: Match pages]
      D[Pair scan pages with template pages<br/>pagePairing.ts, pageMarks.ts]
    end
    subgraph S4[Step 4: Line up]
      E[Line up each page with its blank page<br/>alignment.ts: ORB + homography]
      E --> P[Print masks of each blank page<br/>findPrintToErase, ink.ts]
      P --> F[Refit each field on its own<br/>fieldAlignment.ts: ECC, worker pool<br/>started here, may finish during Read fields]
    end
    subgraph S5[Step 5: Check boxes]
      Q[Model 1: box classifier on the lined-up pages<br/>boxChecks.ts: display only, skipped when not loaded]
    end
    subgraph S6[Step 6: Read fields]
      G{Field type}
      G -->|choice| H[Tick boxes: added ink per option<br/>ink.ts hasAddedInk]
      G -->|text / number / date / signature| I[Crop box + 8 px, erase blank form's print<br/>ink.ts eraseFormPrint]
      I --> J{Writing left?}
      J -->|no| K[status empty]
      J -->|signature| L[confirmed if signed, else empty<br/>value never read]
      J -->|yes| M[Read with the field's allowed characters<br/>comb, not a date: model 4 on oMLX when set<br/>everything else: model 3<br/>fieldReaders.ts, combCells.ts]
      M -.->|model 3 only| W[Find lines of writing: model 2<br/>else blank form's ruled lines; read line by line<br/>paddleDetection.ts, textLines.ts, writingLines.ts]
      M --> N[Format check + strike-through check<br/>fieldFormats.ts, strikeThrough.ts]
      N --> O[status confirmed or review]
    end
  end
  subgraph FE2[Frontend]
    R[Progress bar, preview, values as they arrive<br/>ExtractionStepBar.tsx, ExtractedValuesPanel.tsx]
  end
  A -->|POST /api/extractions/stream| B
  B --> C
  C --> D
  D -->|page with fields missing| X[MissingFormPagesError<br/>before anything is read]
  D --> E
  F --> Q
  Q --> G
  H --> Z[Step 7: Done]
  K --> Z
  L --> Z
  O --> Z
  BE -.->|NDJSON events: step, started, field, finished| R
```

Stage by stage (all in the backend):

| # | Stage | Code | What it does | Constants that matter |
|---|---|---|---|---|
| 1 | Load | `pages/page.ts` `loadPageImages` | Renders every PDF page at 200 DPI (mupdf); decodes JPEG, PNG, WebP or TIFF (sharp), honouring EXIF rotation | `PDF_RENDER_DPI = 200` |
| 2 | Normalise + deskew | `pages/page.ts` `normalisePageWidth`, `pages/deskew.ts` | Scales to A4 at 200 DPI, then turns the page level by finding the angle that sharpens its printed rows. Works on any layout | `NORMALISED_PAGE_WIDTH = 1654`, `MAX_TILT_DEGREES = 15` |
| 3 | Pair pages | `pages/pagePairing.ts`, `pages/pageMarks.ts` | Reads the page-number squares at the foot of each page. Falls back to matching printed content, then to page order. Pages without fields (terms and conditions) may be left out of the scan | Throws `MissingFormPagesError` if a page with fields is missing |
| 4 | Page alignment | `pages/alignment.ts` | ORB features + RANSAC homography warp the scan onto the blank page. Too few matches → plain resize and `isAligned: false` | `MAX_ORB_FEATURES = 5000`, `MIN_INLIER_MATCHES = 30` |
| 5 | Print masks | `formProcessing.ts` `findPrintToErase`, `fields/ink.ts` | Masks of everything printed on the blank page: ink, straight lines, marks | Same for every scan of a template (see [caching](#101-what-to-port-and-what-to-replace)) |
| 6 | Per-field refit | `fields/fieldAlignment.ts`, `fieldAlignmentPool.ts` | Bent paper leaves fields up to ~15 px off after step 4. Each field is refitted (small shift + tilt, ECC) on 40 px of surrounding print. Runs on worker threads | `MAX_FIELD_SHIFT_PX = 20`, `ECC_MAX_ITERATIONS = 50` |
| 7 | Crop + erase | `fields/ink.ts` `eraseFormPrint` | Crops the box + 8 px and whitens the blank form's print. Along printed lines only the scanned line is erased, so writing that touches or crosses a line survives | `FIELD_CROP_MARGIN_PX = 8`, `PRINTED_INK_MARGIN_PX = 4` |
| 8 | Empty / signature | `fields/ink.ts` `hasWritingLeft` | No writing left → `empty`, the model is not called. Signatures report only signed or not | — |
| 9 | Tick boxes | `fields/ink.ts` `hasAddedInk` | Compares each option's box with the blank form. 0 ticked → `empty`, 1 → `confirmed`, more than 1 → `review`. Value = the ticked options' labels | `MIN_ADDED_INK_PER_CHARACTER_AREA = 0.01` |
| 10 | Read | `reading/fieldReaders.ts` and the models | Sends the erased crop to the comb model or the main model and reads it with only the characters the field allows. See [5.1](#51-which-model-reads-a-field) and [5.2](#52-how-the-main-model-reads-a-field) | See [section 5](#5-models) |
| 11 | Check | `formats/fieldFormats.ts`, `formats/commonFormats.ts`, `formats/patternMask.ts`, `fields/strikeThrough.ts`, `reading/textNormalisation.ts` | Strips a label the model read by mistake, then checks the field's common format or form format (pattern, digit counts, date window). Every date field must hold a real date. Repairs a date whose "/" was read as "1" only when exactly one repair gives a real date | Date window per form format |
| 12 | Status | `formProcessing.ts` `readWrittenField`, `reading/fieldReaders.ts` | `confirmed` only if the value is not empty, confidence ≥ threshold, no format problem and no line through the writing. Otherwise `review` | `OCR_CONFIDENCE_THRESHOLD = 0.85` |

Other behaviour worth knowing:

- **Formats that follow a tick box.** A field can take its format from a choice field (a document
  number is an HKID only when "HKID Card" is ticked). Reading such a field waits for its choice.
  The format applies only when exactly one option is ticked (`resolveFormat`), which also looks up
  a form format in the template's `formats`.
- **Values are never changed silently.** A value that fails its format check is returned as read
  (only tidied: spaces removed, HKID brackets added) with a `formatProblem`, and always goes to
  `review`. A guessed date repair is flagged `guessedDateSeparators`.
- **Templates saved before form formats** kept `hkid`, `digits` and `recentDate` on each field.
  `formats/legacyFormats.ts` upgrades them as they are read: HKID and digits without lengths
  become common (`hkid`, `digitsOnly`), digits with lengths become a shared form format per pair
  of lengths, and recent date becomes a 6-month, no-future date window.
  Saving the template writes the new shape.
- **Crossed-out writing.** A long thin line through writing may be a correction. The field goes
  to `review`, because a person must check the correction was the signer's.
- **Streaming.** `prepareExtraction` does stages 1–6 and returns the pages and pending fields
  right away. It throws before any read if the scan can't be used. `readFields(onFieldRead)` then
  reports each field as it finishes, in the order reads complete. Choice, empty and signature
  fields finish first because they need no model.
- **Speed.** Fields are read `OCR_FIELD_READ_CONCURRENCY` (4) at a time and refitted on
  `OCR_ALIGNMENT_WORKER_COUNT` workers (up to 4). A model read takes about 10–30 ms per field. A
  real two-page DDA scan took about 6–7 s in total, most of it image work, not reading.

### 4.1 What the progress bar shows

The extract page shows a progress bar with 7 steps (`frontend/src/features/extraction/ExtractionStepBar.tsx`,
`workflowStages.ts`). Steps 2–6 are the server's `onStep` calls, sent on the
`/api/extractions/stream` NDJSON stream as `{ kind: 'step', step }` when each step **starts**.
Upload and Done are added by the frontend.

| Step | Label | `onStep` value | What runs | What the user sees |
|---|---|---|---|---|
| 1 | Upload | — | The browser sends the file. The server reads the form, loads the template and its blank pages, and renders or decodes every page (`loadPageImages`) | Lasts until the first step arrives. A file that can't be decoded fails here as a plain HTTP error, before the stream starts |
| 2 | Straighten | `straightening` | Scales each page to 1654 px wide and deskews it (`prepareScannedPage`) | — |
| 3 | Match pages | `matchingPages` | Pairs scan pages with template pages by their page-number squares (`pairScannedPages`) and checks no page with fields is missing | A missing page stops the bar here with `MissingFormPagesError` |
| 4 | Line up | `liningUp` | Warps each page onto its blank page (`alignToReference`), builds the print masks (`findPrintToErase`) and starts the per-field refit on the worker pool | When it ends, the `started` event brings the lined-up pages and the list of fields, so the page preview appears |
| 5 | Check boxes | `checkingBoxes` | Runs the box classifier on the lined-up pages (`checkTemplateBoxes`). Display only: it changes no value or status | Almost instant when no box classifier is loaded |
| 6 | Read fields | `readingFields` | Waits for each field's refit, then crops, erases, reads and checks it (stages 6–12 above). Each finished field is sent as a `field` event | Shows "_read_ of _total_" fields; fields appear in the order they finish |
| 7 | Done | — | The `finished` event with `durationMs` | All steps ticked |

How the bar is drawn:

- **Percent.** Steps 1–6 are equal shares of the bar. Read fields fills its share as fields are
  read, so the bar moves smoothly there and jumps between the other steps.
- **Step states.** Steps before the current one are `finished`, later ones `not started`, the
  current one `in progress`. Any error (a `failed` event or an HTTP error) marks the current step `stopped` and the status
  line reads "Stopped at step _n_ of 7: _step_".
- **Screen readers.** Only a change of step is announced ("Step 4 of 7: Line up"), not every
  field, so reading is not interrupted.
- **Timing.** Each server step blocks the event loop while it runs, so the server lets the step
  event out first (`nextEventLoopTurn`). Without that, the bar would jump past steps.

## 5. Models

Four models, all called by the backend. Only model 3 is required; the others are skipped or
replaced when they are missing.

| # | Model | File | Setting | When it's called | If it's missing |
|---|---|---|---|---|---|
| 1 | Box classifier | `models/box-classifier/box-classifier.onnx` + `box-classifier.json` | `OCR_BOX_CLASSIFIER_MODEL_DIR` | Step 5, once per form, on every field box | Skipped. It is display only and changes no value ([`boxCheck`](#7-data-contract)) |
| 2 | Text detection, PP-OCRv6 small | `models/paddle/PP-OCRv6_small_det.onnx` | `OCR_PADDLE_DETECTION_MODEL_PATH` | Each written field model 3 reads, to split it into lines of writing | Lines come from the blank form's ruled lines |
| 3 | Main reading model, PP-OCRv6 medium recognition | `models/paddle/PP-OCRv6_medium_rec.onnx` + `ppocrv6_dict.txt` | `OCR_PADDLE_MODEL_PATH`, `OCR_PADDLE_DICTIONARY_PATH` | Each line of every written field not read by model 4; labels and headings when building a template | Forms can't be read (`PaddleModelUnavailableError`); the health banner says so |
| 4 | Comb model, PaddleOCR-VL 1.8 + a LoRA fine-tune | Served by an oMLX server | `OCR_COMB_OMLX_URL`, `OCR_COMB_OMLX_MODEL`, `OCR_COMB_OMLX_API_KEY` | Comb fields (one box per character) that are not dates | Model 3 reads them |

### 5.1 Which model reads a field

`reading/fieldReaders.ts` picks the model.

- **Comb or not.** A field is a comb when the blank form prints at least 2 cell walls inside its
  box: full walls, or ticks rising from the base line (`fields/combCells.ts`). The test looks at
  the blank form, so it gives the same answer on every scan.
- **Comb fields that are not dates** go to model 4 when `OCR_COMB_OMLX_*` is set: the erased crop
  as a PNG, prompt `OCR:`, temperature 0. Its answer is upper-cased. Confidence is the least
  certain token, or 0 when the answer holds a character the field doesn't allow. Dates go to
  model 3, because model 4 reads a date only as separate day, month and year boxes.
- **When oMLX doesn't answer,** model 3 reads the field, and its readings name `omlx-comb` in
  `fellBackFrom`.
- **Every other field** goes to model 3.

| Constant | Value |
|---|---|
| `MIN_COMB_DIVIDERS` | 2 |
| `BORDER_ZONE_PX` | 10 |
| `MAX_ANSWER_TOKENS` | 48 |
| `REQUEST_TIMEOUT_MS` | 30000 |

### 5.2 How the main model reads a field

`reading/paddleRecognition.ts`, `reading/paddleDetection.ts`, `reading/textLines.ts`, `fields/writingLines.ts`,
`fields/writingBox.ts`, `reading/allowedCharacters.ts`.

1. **Find the lines of writing.** A field with several lines of writing is read one line at a
   time, joined by spaces. Model 2 runs on the erased crop at its own size, rounded to multiples
   of 32 px. Its text regions are grouped into lines where their rows overlap by half. A short
   mark narrower than it is tall (a bracket, a tick) is not a line of its own.
2. **Fall back to ruled lines.** When model 2 is missing, fails or finds no text, the lines are
   the rows between the blank form's lines across the field.
3. **Place each blob of writing** on the line nearest its middle.
4. **Read each line.** Model 3 cuts each line to its writing, resizes it to 48 px high and runs
   it. Greedy CTC decoding picks only the characters the field allows (a digits field → 0–9 and
   space).
5. **Confidence** is the least certain line's least certain character. A written line read as
   nothing gives 0.

The lines used are returned as `writingLines` (see [section 7](#7-data-contract)).

| Constant | Value |
|---|---|
| `MODEL_INPUT_HEIGHT_PX` | 48 |
| Detection `TEXT_THRESHOLD` | 0.3 |
| Detection `MIN_REGION_SCORE` | 0.6 |
| Detection `UNCLIP_RATIO` | 1.5 |
| `SAME_LINE_OVERLAP_SHARE` | 0.5 |
| `STRAY_MARK_HEIGHT_SHARE` | 0.6 |
| Ruled lines `MIN_WRITING_LINE_HEIGHT_PX` | 20 |

### 5.3 Getting the model files

Model files are kept out of git. In production, store models in versioned storage and name every
file by version (see [section 9](#9-training-the-reading-model)).

**Model 3.** The default is the untuned **PP-OCRv6 medium** recognition model and its dictionary,
in `models/paddle/`:

```sh
cd backend-node/models/paddle
curl -LO https://media.githubusercontent.com/media/PT-Perkasa-Pilar-Utama/ppu-paddle-ocr-models/main/recognition/PP-OCRv6_medium_rec.onnx
curl -LO https://raw.githubusercontent.com/PT-Perkasa-Pilar-Utama/ppu-paddle-ocr-models/main/recognition/ppocrv6_dict.txt
```

The model and its dictionary always go together: the loader checks the dictionary has one entry
per model class (`PaddleDictionaryMismatchError`).

**Model 2.** The **PP-OCRv6 small** text detection model goes in the same folder. Export it from
the POC, which checks the ONNX file against PyTorch:

```sh
paddle_training/.venv/bin/python -m paddle_training export-detection v6-small-det \
    ~/ocr-form-scanner/backend-node/models/paddle PP-OCRv6_small_det
```

**Model 1.** `box-classifier.onnx` and `box-classifier.json`, as exported by the box classifier's
own training project, go in `models/box-classifier/`.

**Model 4.** The comb model is a LoRA adapter for PaddleOCR-VL 1.8, trained in a separate project
and delivered as a package with its own deploy script and README. The script downloads the base
model, merges the adapter into it, checks the result against the package's scores and installs it
into oMLX. oMLX runs only on Apple Silicon Macs. Set `OCR_COMB_OMLX_URL` and `OCR_COMB_OMLX_MODEL`
to the server and model id it serves.

## 6. Settings and dependencies

Runtime packages (from `package.json`): `@techstark/opencv-js` 4.10, `mupdf`, `sharp`,
`onnxruntime-node`, `dayjs`, `zod`. Node 24 or later (`engines`).

**Settings the flow uses:**

| Setting (POC env var) | Default | Purpose |
|---|---|---|
| `OCR_PADDLE_MODEL_PATH` | `models/paddle/PP-OCRv6_medium_rec.onnx` | Model 3: reads handwriting, and labels when building templates |
| `OCR_PADDLE_DICTIONARY_PATH` | `models/paddle/ppocrv6_dict.txt` | That model's characters |
| `OCR_PADDLE_DETECTION_MODEL_PATH` | `models/paddle/PP-OCRv6_small_det.onnx` | Model 2: finds the lines of writing in each field. Without the file, the blank form's ruled lines are used |
| `OCR_COMB_OMLX_URL` | not set | Model 4: oMLX server that reads comb fields (one box per character). Not set: model 3 reads them. Set this and the model id, or neither |
| `OCR_COMB_OMLX_MODEL` | not set | The comb model's oMLX model id |
| `OCR_COMB_OMLX_API_KEY` | not set | oMLX API key, when the server asks for one |
| `OCR_BOX_CLASSIFIER_MODEL_DIR` | `models/box-classifier` | Model 1: box classifier for `boxCheck` (display only) |
| `OCR_CONFIDENCE_THRESHOLD` | `0.85` | Below this, a value goes to review |
| `OCR_FIELD_READ_CONCURRENCY` | `4` | Fields read at once |
| `OCR_ALIGNMENT_WORKER_COUNT` | CPU cores − 1, at most 4 | Field refit workers; more than 4 gave no gain |
| `OCR_MAX_UPLOAD_BYTES` | 20 MiB | Upload limit |

## 7. Data contract

All types are in `src/shared/schemas.ts`, with zod schemas for anything that crosses a boundary. The
frontend keeps its own copy of the schemas in `frontend/src/api/schemas.ts`; change both together.

- **`Template`**: `id`, `name`, `pages` (sizes of the normalised blank pages), `formats` (the
  form's own named rules, see [two kinds of format](#3-building-a-template-from-a-blank-form)), `fields`.
  Each `TemplateField` has `key` (camelCase, unique), `label`, `fieldType`
  (`text | number | date | choice | signature`), `pageIndex`, `box` (pixels on the normalised
  page), `options` (choice fields only) and an optional `format`.
- **`ExtractionResult`**: `values` (key → string) for quick use, and `fields` with the detail per
  field: `value`, `status` (`confirmed | review | empty`), `confidence`, `formatProblem`,
  `readings` (what the model read, before tidying: `engine`, `model`, `text`, `confidence`, and
  `fellBackFrom` when the comb model didn't answer), `cropImageDataUrl`, `readDurationMs`, and
  `boxCheck` when the box classifier loaded, and `writingLines` when the Paddle model read the
  value. Also `pages` (each aligned page and `isAligned`) and `durationMs`.
- **`boxCheck`** is what the box classifier (`boxChecks/boxClassifier.ts`, model in
  `OCR_BOX_CLASSIFIER_MODEL_DIR`) saw on the lined-up page: for a written field its state
  (`empty | normal | struck | slash`) and script (`digits | english | chinese | mixed`), for a
  choice each option's tick (`empty | ticked | cancelled`), each with a confidence. It is shown for
  comparison only and changes no value or status. The v5 model was trained on tight comb and line
  boxes, so on whole-cell boxes its state is often wrong. Leave it out of a port unless you need it.
- **`writingLines`** is how the Paddle reader split the field's crop into lines: `source`
  (`detection` = the detection model's lines, `ruledLines` = the model found no text so the blank
  form's ruled lines were used, `none` = neither, read as one line), `cropWidth` / `cropHeight`
  (the size of `cropImageDataUrl`), `textRegions` (where the model found text: `top`, `bottom`,
  `left`, `right` in crop pixels) and `lines` (`top`, `bottom` of each line it was given). The
  reader reads only lines with writing in them, so `lines` can hold more lines than it read. It
  is shown for checking (the **Line detection** button beside the extracted values) and changes
  no value or status. Comb fields read by the oMLX model, tick boxes, signatures and empty fields
  have none. Leave it out of a port unless you need it.
- **Steps**: `prepareExtraction` and `readFields` call `onStep` with `straightening`,
  `matchingPages`, `liningUp`, `checkingBoxes` and `readingFields` as each starts.
  See [what the progress bar shows](#41-what-the-progress-bar-shows).
- **Errors** are `AppError` subclasses in `src/shared/errors.ts` with an HTTP status and code
  (`MissingFormPagesError` carries the missing page numbers, `UnsupportedFileError` covers files
  that can't be decoded, and `PaddleModelUnavailableError` means the model could not be loaded).

Values are strings exactly as read. Dates and amounts are checked, not parsed or reformatted.
Your app decides what `review` means in its workflow. Treat `confirmed` as "the model is sure and
nothing looks wrong", not as proof the value is right.

## 8. Checking accuracy

The POC has two scoring tools. Port them, or keep the POC repo next to your app to run them. Run
them before and after the port: the numbers must match. After that, run them whenever detection,
image handling or the model changes.

- **`npm run score-reading`** extracts every scan in a reading set and compares each field with
  the correct value. A reading set is a folder of answer files:

  ```json
  { "templateId": "…", "scanFile": "DDA-Sample-1.pdf", "values": { "bankNo": "024", "bankName": "" } }
  ```

  It reports, per field type, exact matches, the character error rate, **confirmed-wrong**
  values (wrong but marked `confirmed`, so no one would check them) and read time. Today's
  baseline on `data/reading-set` (2 real DDA scans + 3 synthetic forms, 58 fields) is
  **51/58 exact, 0 confirmed-wrong**. Confirmed-wrong is the number that matters most: it must
  stay at 0.
- **`npm run score-detection`** compares field detection with every saved template.

Two real scans are too few to trust small differences. A gap of 1–3 fields is noise. Collect real
scans of every form type (see [9.3](#93-after-release-weekly-training-on-real-data)).

## 9. Training the reading model

This section covers model 3, the main reading model, which is trained here. Detection and image
handling are fixed rules; they change through code, scored with the tools above. The comb model
(model 4) is a LoRA fine-tune trained in a separate project and delivered as a package
([5.3](#53-getting-the-model-files)); its training is not covered here.

### 9.1 Where the training code is

The training code lives outside this repo, in the POC folder
`~/Downloads/empf-ocr-dde-poc-main/`:

- `filler/` draws synthetic filled forms: CASIA handwriting samples and handwriting fonts written
  into the real blank forms, with simulated scan effects.
- `paddle_training/` makes training crops, fine-tunes PP-OCRv5 server or PP-OCRv6 medium in
  PyTorch (weights from Hugging Face, nothing from Baidu's servers) and exports ONNX files the app
  loads unchanged. A notebook (`train_models.ipynb`) runs the same steps with charts.

That folder is **not under version control**. Put it in git before anyone else depends on it.

### 9.2 Now: training on generated data

```sh
# from ~/Downloads/empf-ocr-dde-poc-main
PY=paddle_training/.venv/bin/python

# 1. Training crops, cut the way the app cuts them, balanced by content kind
$PY -m paddle_training make-data runs/paddle-data/<name> --forms-per-type 200

# 2. Fine-tune; the golden set is scored every epoch and never trained on
$PY -m paddle_training train --model v6-medium --data runs/paddle-data/<name> \
    --out runs/paddle-models/<run> --epochs 3 --learning-rate 1e-5 --golden data/golden/<version>

# 3. Export the ONNX model + dictionary into the app
$PY -m paddle_training export runs/paddle-models/<run>/best \
    ~/ocr-form-scanner/backend-node/models/paddle/finetuned <run>

# 4. Score it in the app, then score the current model the same way, back to back
cd ~/ocr-form-scanner/backend-node
OCR_PADDLE_MODEL_PATH=models/paddle/finetuned/<run>.onnx \
OCR_PADDLE_DICTIONARY_PATH=models/paddle/finetuned/<run>_dict.txt \
  npm run score-reading
npm run score-reading
```

How the crops are made (`paddle_training/crops.py`): each page at 1654 px, the field box + 8 px,
blank-form print erased as the app does, plus small misalignments and dust specks, because real
crops have them. `make-data` balances crops by **content kind** (digits, English, Chinese, dates,
amounts, letters-and-digits, emails), not by form, so the model learns to read any form. About
one writer in ten is kept for validation.

**What we have learned so far:**

- **Fine-tuning on generated data has made the model worse in the app every time.** The best run
  scored 38/58 with 4 confirmed-wrong, against 51/58 and 0 for the untuned model. Its validation
  scores (86–93%) looked good only because validation comes from the same generator. The main
  failure: it read every hooked handwritten "1" as "7" at about 0.99 confidence, a style the
  generator never draws. **The untuned model stays the default.**
- **Judge a model only with `score-reading` in the app,** against the untuned model, on the same
  code, back to back. Training-time validation can't show forgetting.
- **Labels must match the ink.** The filler writes most Latin text in capitals but kept the
  record's mixed case as the label, so every set so far taught "capitals on paper → mixed-case
  label". Fix this in `crops.to_label` (or the filler) before the next run.
- **Licensing.** CASIA-HWDB is licensed for research only. A model trained on it must not go to
  production without a commercial licence. That alone means generated data is for experiments,
  and the production model must come from real data (and licensed fonts).

### 9.3 After release: weekly training on real data

Real reviewed forms are the training data production needs: real pens, real scanners, real staff
corrections. The weekly loop has five parts. Parts 1, 2 and 4 must be built in your app; the POC
does not have them yet.

```
week's reviewed forms
  → 1. capture verified crops (in your app, at review time)
  → 2. build the week's training set
  → 3. train from the untuned base on all real data so far + some generated data
  → 4. gate: score against the current model on the golden set; promote only if no worse
  → 5. roll out, keep the previous model for rollback, watch review and correction rates
```

**Before anything is stored:** crops hold personal data (names, HKID numbers, bank accounts,
addresses). Get sign-off from compliance / data protection on what is kept, for how long, where,
who can read it, and how a deletion request reaches the training data and the golden set. Encrypt
it at rest. Training needs only the crops and their values, never the whole scan, except for the
golden set below.

#### 1. Capture verified crops at review time

When a reviewer finishes a form, save one row per written field (`text`, `number`, `date`) that
had writing:

| Field | Source |
|---|---|
| `image` | The crop the reader was given, saved as **PNG** (lossless). `cropImageDataUrl` is a JPEG at quality 85, so don't train on it. Capture the raster passed to `FieldValueReader.readField`: wrap the reader, as the golden-set crop recorder in `scripts/goldenSet.ts` does |
| `label` | The value the reviewer confirmed, **exactly as written on the paper** (same case, same characters), with runs of spaces collapsed to one. Not the tidied value: HKID brackets and repaired dates are added by the format check, not written by the customer |
| `modelText`, `confidence`, `status` | What the model read, so you can measure corrections |
| `wasCorrected` | Whether the reviewer changed the value |
| `form`, `templateId`, `templateVersion`, `key`, `fieldType`, `formatKind` (the common format name, or `pattern`, `digits` or `dateWindow`) | For per-form and per-field-type scoring |
| `scanSha256` | Hash of the uploaded file: groups crops by scan and guards the golden set |
| `modelVersion` | Which model read it |
| `source` | `"production"` (generated crops say `"synthetic"`) |

Rules:

- **Only fields a person checked go into training.** Every `review` field is checked. Also
  check a random sample of `confirmed` fields. Without it, the model trains on its own unchecked
  output and its mistakes become labels.
- Skip fields the reviewer marked unreadable, signatures, tick boxes and empty fields.
- Keep the reviewer's identity out of the training row.

#### 2. Build the training set

`paddle_training` reads a folder holding `train.jsonl`, `validation.jsonl` and the crops. It uses
these row fields: `image`, `label`, `form`, and optionally `script`, `fieldType`, `source`. Today
only `make-data` writes such a folder, from generated forms. Add a command that writes one from
the captured rows:

- **Split by scan, not by field,** so crops from one form are never in both train and validation.
  Use `scanSha256` where the generator uses the writer.
- **Use all real data collected so far** (within the retention period), not only this week's.
  One week is too narrow, and training on it alone would forget the rest.
- **Mix in some generated data** for content kinds that are rare in real forms (emails, some
  Chinese characters), so the model doesn't lose them. Start with about a third generated and
  adjust by what scoring shows. Once real data covers every kind, reduce it.
- `train --golden` refuses to start if any crop comes from a golden scan. Keep that check.

#### 3. Train

- **Start each week from the untuned base model,** not from last week's model. Each run is then
  reproducible from its data alone, and mistakes don't build up from week to week.
- Use a low learning rate and few epochs: `--learning-rate 1e-5 --epochs 3` is where the last
  runs settled. `train` treats the untuned model (epoch 0) as a candidate too, so a run that only
  gets worse keeps the base model.
- Training on a Mac GPU (MPS) took about 4.6 min per epoch for one generated set. Any machine
  with PyTorch will do. Schedule it as a weekly job with its logs and `history.json` kept.
- Name every output by version, such as `v6-medium-prod-2027w03`, and keep its data folder,
  `history.json` and scores together.

#### 4. Gate: promote only a model that is no worse

**The golden set** is real scans with checked values that are **never trained on**:

- Build v1 from the first weeks after release. Pick by scan, cover every form type, both
  scripts and every content kind. A few hundred fields is a useful start.
- Keep the **full scans** of golden forms, with their answer files, under the same data rules.
  Then `npm run score-reading -- --reading-set <golden folder>` scores each model through the
  whole app flow: alignment, erasing, allowed characters and format checks. The POC's Python
  `score-golden` scores crops only and skips the allowed-character rule, so use it for quick
  checks only.
- A golden set is written once and never changed (`export-golden-crops` refuses a folder that
  isn't empty). To grow it, cut a new version and re-score the current model on it, so results
  stay comparable.

**Promotion rule**, scored back to back on the same code against the model in production:

1. Confirmed-wrong is **not higher** (target 0). This rule always wins.
2. Exact matches are **not lower** overall.
3. **No field type and no form type** gets worse by more than noise.
4. A person looks at every new confirmed-wrong and every field that went from right to wrong.

If any rule fails, keep the current model and look at why before next week.

#### 5. Roll out and watch

- Change the model and dictionary paths to the new version. Keep the previous version deployed
  so rolling back is a config change.
- Record `modelVersion` with every extraction (part 1 already captures it).
- Watch, per week and per field type: the share of fields sent to review, the share of fields
  reviewers corrected, and corrections to `confirmed` values found by the random sample. A rise
  after a promotion means roll back.
- If review rates stay high for a field type, consider the confidence threshold. Change it only
  by scoring: a lower threshold sends fewer fields to review but can raise confirmed-wrong.

## 10. Porting to production

### 10.1 What to port and what to replace

**Copy as is** (pure logic, no framework):

- `src/flows/*`, `src/templates/*` (except `templateStore.ts`), `src/pages/*`, `src/fields/*`
  (except the worker detail below), `src/boxChecks/*`, `src/reading/*` (see the "leave out"
  list), `src/formats/*`, `src/scoring/*`, `src/shared/*`.
- Their unit tests. They run under Jest with `--experimental-vm-modules` (see `package.json`).

**Replace with your app's own:**

| POC piece | What it does | What to put in its place |
|---|---|---|
| `src/api/*` (Fastify routes, multipart, NDJSON stream) | HTTP | Your app's routes or job handlers. Call `prepareExtraction` / `readFields` directly. If your UI shows values as they arrive, keep the event shape `step`… → `started` → `step`… → `field`… → `finished` / `failed` |
| `src/templates/templateStore.ts` | Template JSON + blank PNGs on disk | Your database and object storage. The flow needs `template` (validated with `templateSchema`) and `blankPages: Raster[]` (decode the stored PNGs with `decodeImage`). Validate templates with the zod schemas whenever you load them |
| `src/app/config.ts` (`OCR_*` env vars, `.env`) | Settings | Your app's config. Only the settings in [section 6](#6-settings-and-dependencies) are used |
| `src/api/dependencies.ts` | Wires readers, aligner, detector | Your app's composition root. Create the Paddle reader **once** per process; it keeps one ONNX session per model, the text detection model included. Field values are read with `createValuePaddleEngine` (recognition + detection); template labels with `createPaddleEngine` (recognition only) |
| `src/app/server.ts` warm-up | Loads the models and starts workers at boot | Call `warmUpModels` and `fieldAligner.start()` at startup so the first form isn't slow. Warm-up loads the detection model too |

**Watch out for:**

- **The worker pool runs TypeScript source.** `fieldAlignmentPool.ts` starts workers from
  `./fieldAlignmentWorker.ts` with `--import tsx`. If your app compiles to JavaScript, point
  `FIELD_ALIGNMENT_WORKER_URL` at the built `.js` file and drop `WORKER_EXEC_ARGV`. Without
  workers, `inProcessFieldAligner` works but uses one core.
- **OpenCV loads with top-level `await`** (`shared/openCv.ts`), so the code must run as ES
  modules. It also removes the process-wide error handlers the WebAssembly build installs; keep
  that.
- **Print masks are recomputed for every scan** (stage 5). They depend only on the blank page,
  so cache them per template version for a quick speed-up.
- **Results hold personal data.** Each field carries `cropImageDataUrl` (the crop it was read
  from) and every page carries `imageDataUrl`. Don't log results, and treat the crops as you
  treat the scan. The POC never writes filled forms to disk.

**Leave out** (not used by the flow):

- The `paddleEnglishModelPath` / `paddleEnglishDictionaryPath` settings: not read anywhere.
- `ReadFieldOptions.linesKeptCrop` and the `linesKeptCrop` built in `prepareWrittenField`: kept
  for a training experiment; the reader ignores it. Dropping it saves about 130 ms a page.
- `showStraighteningPreview`: a development aid.

### 10.2 Porting checklist

- [ ] Copy the modules listed in [10.1](#101-what-to-port-and-what-to-replace) with their tests;
      tests pass in your app.
- [ ] Template storage in your database, validated with `templateSchema`; blank pages stored as
      the normalised PNGs.
- [ ] Routes or jobs call `prepareExtraction` / `readFields`; scan errors (`MissingFormPagesError`,
      `UnsupportedFileError`) shown to the user.
- [ ] Paddle reader and field aligner created once at startup and warmed up; worker path fixed
      for compiled JavaScript.
- [ ] Model files in versioned storage; paths in your config.
- [ ] Results and crops never logged; crop retention agreed with compliance.
- [ ] `score-reading` on the POC reading set gives the same numbers in your app (51/58, 0
      confirmed-wrong today).
- [ ] Review screen records the corrected value exactly as written, and saves the capture rows
      from [9.3 part 1](#1-capture-verified-crops-at-review-time).
- [ ] Training code in git; command to build a training set from captured rows; weekly job;
      golden set v1; promotion gate; review and correction rates on a dashboard.
- [ ] Commercial licence for training data before any trained model reaches production.

## 11. Known limits

- **Bent or curled paper.** Page alignment plus the per-field refit handle mild bends. A
  phone photo of bent paper (DDA-Sample-1) still leaves comb dividers at the far end of long
  fields. Full-page flattening was prototyped but is **not** in the flow. Decide on it once real
  scanner scans of folded or creased forms are available.
- **Several lines per field.** A box with two written lines (the DDA name box: English over
  Chinese) is read line by line and joined with a space. Without the detection model, lines come
  only from the blank form's ruled lines, so two lines written in a box ruled for one are still
  read as one. The detection model has not yet been scored on the reading set: run
  `score-reading` with and without it before relying on it.
- **Common misreads.** A "/" read as "1" in dates (repaired when unambiguous, sent to review) and
  digit-for-digit swaps. Low confidence sends most of them to review.
- **Field detection** is rule-based. Unusual layouts need boxes added by hand in the template
  editor.
- **Little real test data.** Accuracy figures rest on two real scans plus generated forms.
