# Demo script (3–5 minutes)

**Setup before recording:**

- Stack running, all six workflows published, Google and Telegram connected.
- Sheet open with only the header rows. Telegram open (desktop or phone mirror). Gmail → Drafts open.
- Terminal in the project folder with `export KEY=<WEBHOOK_API_KEY>`.
- Send one throwaway lead first, so the model is already loaded and you avoid the ~50 s cold start on camera.
- Use only fictional data.

---

### 0:00 – 0:20 · The problem

> "Small businesses get enquiries from forms, referrals and social media, and someone copies them into a spreadsheet. Leads get lost, duplicates pile up, and nobody knows which one is urgent. LeadFlow AI automates that, using n8n and an AI model that runs locally on this laptop. No AI API fees, and customer data never leaves the machine."

Show the README architecture diagram for 3 seconds.

### 0:20 – 0:50 · 1–2. A customer submits a lead; the webhook receives it

```bash
curl -i -X POST http://localhost:5678/webhook/leadflow/lead \
  -H "Content-Type: application/json" -H "X-API-Key: $KEY" \
  --data @sample-data/valid-lead.json
```

> "The website posts the enquiry to a secured webhook. We get `202 accepted` back, but only after the lead is safely saved."

Point at `HTTP/1.1 202` and `"status":"accepted"`.

### 0:50 – 1:20 · 3. Validation and duplicate checking

Open *LeadFlow 01 · Lead Intake* → **Executions** → the latest run.

> "First the API key is checked, then over fifteen validation rules, then normalisation: lower-case email, international phone format, server timestamp. Then two duplicate checks: have we seen this submission ID, and is this a returning customer?"

Click *Validate & Normalize Lead* and show its output.

### 1:20 – 1:50 · 4–5. AI classification and lead scoring

Open *LeadFlow 02* → latest execution → *Ask Ollama to Classify* → *Calculate Lead Score*.

> "Llama 3.2 classifies the lead: urgency high, business fit strong, plus a one-line summary. The output is locked to a JSON schema and validated. The **score is not decided by the AI**. It comes from rules in a config file, and every score lists its reasons: strong fit, high urgency, budget provided…"

### 1:50 – 2:10 · 6. Google Sheets record

Switch to the sheet.

> "Here's the lead in the CRM: score 100, priority high, the AI summary, and the processing status reached `completed`."

### 2:10 – 2:30 · 7. Telegram notification

Show the phone or Telegram window.

> "High and medium leads ping the sales team straight away. Email and phone are deliberately left out of the chat message."

### 2:30 – 2:55 · 8. Gmail follow-up draft

Open Gmail → Drafts.

> "A personalised follow-up is waiting as a **draft**. It's checked so it never invents prices or availability, and nothing is sent until a human clicks Send."

### 2:55 – 3:25 · 9. Duplicate submission handling

Re-run the exact same `curl`.

> "Forms often resend after a timeout. Same submission ID → `already_received`. No second row, no second Telegram ping."

Then send the returning customer:

```bash
curl -s -X POST http://localhost:5678/webhook/leadflow/lead -H "Content-Type: application/json" \
  -H "X-API-Key: $KEY" --data @sample-data/returning-customer.json
```

> "But the same person with a *new* enquiry is kept, and flagged as a returning customer."

Show the new row with `is_returning_customer = yes`.

### 3:25 – 4:15 · 10. Error handling

Invalid input:

```bash
curl -s -X POST http://localhost:5678/webhook/leadflow/lead -H "Content-Type: application/json" \
  -H "X-API-Key: $KEY" --data @sample-data/invalid-lead.json
```

> "Bad input gets a clear 400, 'A valid email address is required', with no internal details."

AI outage:

```bash
docker stop leadflow-ollama
curl -s -X POST http://localhost:5678/webhook/leadflow/lead -H "Content-Type: application/json" \
  -H "X-API-Key: $KEY" -d '{"submission_id":"demo-outage-1","full_name":"Priya Nair","email":"priya.nair@example.org","service_interest":"Appointment reminder automation","message":"We need WhatsApp reminders for patients as soon as possible."}'
docker start leadflow-ollama
```

> "If the AI is down, the lead isn't lost. After three retries a rule-based classifier takes over, and the sheet records that the fallback was used."

Show `ai_source = fallback:OLLAMA_UNAVAILABLE` in the sheet (after ~30 s).

> "Any workflow failure goes to a central error handler that logs it without personal data and alerts the ops chat. Every 15 minutes a recovery sweep retries unfinished leads, with exponential backoff."

Show an ops alert in Telegram if you have one, or *Processing_Log*.

### 4:15 – 4:40 · Daily report and close

Open *LeadFlow 04* → **Execute workflow** → show the Telegram summary and the `Daily_Reports` row.

> "Every evening the owner gets a summary: new leads by priority, duplicates, failures, follow-ups pending. All numbers are calculated, none are AI-generated. Everything here is free, runs locally, and is documented and tested. Thanks for watching."
