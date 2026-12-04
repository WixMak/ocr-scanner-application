# OCR Form Scanner

Turn a blank form into a template, then read filled-in copies (handwriting, Chinese, English,
numbers) back as JSON. Everything runs locally on the CPU: OpenCV and PaddleOCR.

## How it works

1. **Template from a blank form.** OpenCV finds the underlines, table cells, tick boxes and blank
   space beside printed text. **PaddleOCR** then reads the printed text next to them. Each
   field is named after its label, with a camelCase key (`姓名 Full Name` → `fullName`) and a type
   guessed from the label's words. Each tick box is named after the text printed beside it, and
   that text becomes the field's value when the box is ticked. Sections headed "For Bank Use
   Only" or "For Internal Use Only" are left out. If the PaddleOCR model can't be loaded, the
   fields are still found but left unnamed. You review the boxes in the browser, fix names and
   types, then save.
2. **Values from a filled form.** The scan is lined up with the blank template (ORB + homography).
   A bent or curled page still leaves parts of it several pixels off, so each field is then fitted
   again on its own (a small shift and tilt, ECC) before it is cropped. The blank form's print is
   erased from the crop, and a field with nothing left is returned as empty without calling OCR.
   Every other field is read once by the **PaddleOCR** recognition model.

   A value the model is less confident about than the threshold is flagged *needs review*, and so
   is a field with a line drawn through its writing, because it may be a correction. Tick
   boxes are read by OpenCV ink detection, without a model. **Signature** fields are never read:
   they report only whether the box was signed (status `confirmed` or `empty`, empty value).
   Each field in the result shows the crop it was read from, with the printed form erased
   (`cropImageDataUrl`).

   Each field reports how long its model call took (`readDurationMs`), and the result reports the
   total time for the whole form (`durationMs`). Both are shown in the browser and kept in the
   JSON export.

Filled forms are never written to disk. Only templates (JSON + the blank form image) are stored, in
`backend/data/`.

## Requirements

- macOS (Apple Silicon) or Linux, Python 3.12 via [uv](https://docs.astral.sh/uv/), Node 20+
- A PaddleOCR text-recognition model in ONNX format and its dictionary, in
  `backend-node/models/paddle/` (not in git):
  ```sh
  cd backend-node/models/paddle
  curl -LO https://media.githubusercontent.com/media/PT-Perkasa-Pilar-Utama/ppu-paddle-ocr-models/main/recognition/PP-OCRv5_server_rec_infer.onnx
  curl -LO https://raw.githubusercontent.com/PT-Perkasa-Pilar-Utama/ppu-paddle-ocr-models/main/recognition/ppocrv5_dict.txt
  ```
  To use a fine-tuned model, export it from PaddleOCR, convert it with `paddle2onnx`, and point
  `OCR_PADDLE_MODEL_PATH` and `OCR_PADDLE_DICTIONARY_PATH` at it. Score it with
  `npm run score-reading`.

## Run it

```sh
# 1. Backend (http://127.0.0.1:8000)
cd backend
uv sync
uv run uvicorn app.main:app --host 127.0.0.1 --port 8000

# 2. Frontend (http://localhost:5173), in another terminal
cd frontend
npm install
npm run dev
```

### Try it with sample forms

```sh
cd backend
uv run python -m scripts.make_sample_forms   # writes data/samples/
```

This writes a bilingual blank form and three filled copies with handwriting-style fonts. The
copies are slightly rotated and noisy, like a real scan. Upload `blank_form.png` on **Templates →
New template**, save it, then upload a `filled_0N.jpg` on **Extract values**.

## Configuration

Set these as environment variables or in `backend/.env`:

| Variable | Default | Purpose |
|---|---|---|
| `OCR_PADDLE_MODEL_PATH` | `backend-node/models/paddle/PP-OCRv5_server_rec_infer.onnx` | PaddleOCR recognition model that reads labels and filled-in values |
| `OCR_PADDLE_DICTIONARY_PATH` | `backend-node/models/paddle/ppocrv5_dict.txt` | The character dictionary that model was trained with |
| `OCR_CONFIDENCE_THRESHOLD` | `0.85` | Below this, a value is flagged for review |
| `OCR_DATA_DIR` | `backend/data` | Template storage |
| `OCR_MAX_UPLOAD_BYTES` | `20971520` | Upload size limit |
| `OCR_SHOW_STRAIGHTENING_PREVIEW` | `false` | Development only: adds each page as uploaded to the extraction result, with a "Show scan as uploaded" button to check straightening |

## Adding a new kind of form

Field detection on blank forms uses fixed OpenCV rules. Each saved template is the correct answer
for its blank form, so every template you save becomes a check the rules must keep passing.

1. Upload the blank form, fix the detected fields in the editor and save it as a template.
2. Score detection against every saved template:

   ```sh
   cd backend
   uv run python -m scripts.score_detection
   ```

   It prints, per template, how many saved fields detection found, missed and made up, plus
   choice fields found with the wrong number of options. Every difference is listed in
   `data/reports/`. A detected field counts as found when its box overlaps the saved one by at
   least half (intersection over union).
3. If the new form scores badly, change the rules in `app/services/field_detection.py` and score
   again. Keep a change only if no template scores worse than before.

## API

| Method | Path | |
|---|---|---|
| `POST` | `/api/templates/drafts` | Upload a blank form (`file`) → detected fields |
| `GET` | `/api/templates/drafts/{draftId}/image` | Normalised blank form image |
| `POST` / `GET` | `/api/templates` | Save a draft as a template / list templates |
| `GET` / `PUT` / `DELETE` | `/api/templates/{id}` | Read, update, delete |
| `GET` | `/api/templates/{id}/image` | Template image |
| `POST` | `/api/extractions` | Filled form (`file`, `templateId`) → values JSON |
| `POST` | `/api/extractions/stream` | Same input → one JSON event per line, so values can be shown as they are read |
| `GET` | `/api/health` | Whether the PaddleOCR model loads |

Example extraction response (trimmed):

```json
{
  "templateId": "…",
  "isAligned": true,
  "durationMs": 8150,
  "values": { "full_name": "陈大文 Chan Tai Man", "phone": "9123 4567", "signed_date": "" },
  "fields": [
    {
      "key": "phone", "value": "9123 4567", "status": "confirmed", "confidence": 0.99,
      "readDurationMs": 3420,
      "readings": [{ "engine": "paddle", "text": "9123 4567", "confidence": 0.99 }]
    }
  ]
}
```

The stream sends the pages and fields to read first, then each field as soon as it is read (in the
order the reads finish), then the total time. A scan that can't be used, such as one missing a form
page, is still an HTTP error; a failure after the stream has started ends it with a `failed` event:

```text
{"kind":"started","templateId":"…","templateName":"…","pages":[…],"fields":[{"fieldId":"…","key":"phone",…}]}
{"kind":"field","field":{"key":"phone","value":"9123 4567","status":"confirmed",…}}
{"kind":"finished","durationMs":8150}
{"kind":"failed","status":503,"error":{"code":"ocr_engine_unavailable","message":"…"}}
```

## Development

```sh
# backend
uv run pytest                  # unit tests (fakes at the OCR boundary)
uv run pytest -m integration   # real PaddleOCR model
uv run ruff check . && uv run ruff format --check .

# frontend
npm run type-check && npm run lint && npm test
```

## Limitations

- PDFs: only the first page is used.
- Field detection relies on rules (underlines, table cells, `label:` + blank space). Unusual
  layouts may need boxes added by hand in the editor.
- Values are returned as strings exactly as read. Dates and amounts are not parsed or reformatted.
