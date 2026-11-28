# Credential setup

LeadFlow uses four n8n credentials. The workflow files refer to them **by ID only**. They contain no secrets.

| n8n credential name | ID | Type | Used for |
|---|---|---|---|
| LeadFlow Webhook API Key | `lfWebhookKey0001` | Header Auth | authenticating incoming leads |
| LeadFlow Google Sheets | `lfGoogleSheets01` | Google Sheets OAuth2 | CRM storage, logs, reports |
| LeadFlow Gmail | `lfGmailOAuth0001` | Gmail OAuth2 | creating drafts |
| LeadFlow Telegram Bot | `lfTelegramBot001` | Telegram API | notifications and alerts |

You can create them in two ways:

- **Script (recommended):** put the secrets in `.env`, then run `node scripts/setup-credentials.mjs`. The script pipes them into n8n's *encrypted* store with exactly these IDs. Afterwards you may delete the secrets from `.env`.
- **UI:** in n8n go to **Credentials → Add credential**, pick the type, and use exactly the names above. Then open each workflow and select the credential on any node that shows a warning.

All of these services are free. None of them needs a paid plan.

---

## 1. Google Cloud project (one time, ~10 min)

1. Go to <https://console.cloud.google.com/> and create a project, e.g. `leadflow-ai`. No billing account is needed.
2. Enable the APIs: go to **APIs & Services → Library**, then enable **Google Sheets API** and **Gmail API**.
3. Set up the OAuth consent screen: **APIs & Services → OAuth consent screen**.
   - User type: **External**. App name: `LeadFlow AI`. Add your email as support and developer contact.
   - Scopes: none needed here (n8n requests them).
   - **Test users: add your own Google address.** While the app is in *Testing* mode, only listed test users can sign in.
4. Create the client: **APIs & Services → Credentials → Create credentials → OAuth client ID**.
   - Application type: **Web application**.
   - Authorised redirect URI: `http://localhost:5678/rest/oauth2-credential/callback`
   - Copy the **Client ID** and **Client secret** into `.env` as `GOOGLE_OAUTH_CLIENT_ID` and `GOOGLE_OAUTH_CLIENT_SECRET`.

> **Testing-mode limitation:** Google expires refresh tokens for apps in *Testing* status after **7 days**. When that happens, Sheets and Gmail calls fail with an auth error. Fix it by clicking *Sign in with Google* again on both credentials. For long-running use, publish the consent screen ("In production"). For personal use with sensitive scopes, Google shows an "unverified app" warning that you can click through.

## 2. Create the CRM spreadsheet

1. Create a new Google Sheet named, for example, `LeadFlow CRM`.
2. Create **three tabs** with these exact names: `Leads`, `Processing_Log`, `Daily_Reports`.
3. Paste each header row into row 1 of its tab. The rows are in `sample-data/sheet-templates/`. For each tab, open the CSV in a text editor, copy the single line, paste it into cell A1, then use **Data → Split text to columns**. Alternatively, use **File → Import → Upload → Insert new sheet** with each CSV and rename the tab.
4. Copy the spreadsheet ID from the URL into `.env` as `GOOGLE_SHEET_ID`:
   `https://docs.google.com/spreadsheets/d/`**`1AbC…xyz`**`/edit`
5. Restart so n8n sees the new value: `docker compose up -d`.
6. **Restrict access:** **Share** → keep it *Restricted* → add only people who need it. Never use "Anyone with the link".

Recommended extras:

- Freeze row 1 (**View → Freeze → 1 row**).
- Protect the header row and the `submission_id` / `lead_id` columns (**Data → Protect sheets and ranges**) so nobody renames a column. The workflows match columns by header name.

## 3. Connect Google in n8n

After `node scripts/setup-credentials.mjs` (or after creating the credentials by hand):

1. Open <http://localhost:5678> → **Credentials**.
2. Open **LeadFlow Google Sheets** and click **Sign in with Google**, choose your account, and allow access.
3. Do the same for **LeadFlow Gmail**.

Both should show *"Connected"* or *"Account connected"*.

Scopes requested: Google Sheets read and write, and Gmail. LeadFlow only ever **creates drafts**. It never calls *send*. The automated validator (`tests/scripts/validate-workflows.mjs`) fails if any Gmail node uses something other than drafts.

## 4. Telegram bot

1. In Telegram, open **@BotFather**, send `/newbot`, and pick a name and a username ending in `bot`.
2. BotFather replies with a token like `1234567890:AA…`. Put it in `.env` as `TELEGRAM_BOT_TOKEN`.
3. **Get your chat ID:** send any message to your new bot, then open
   `https://api.telegram.org/bot<TOKEN>/getUpdates` in your browser and look for `"chat":{"id":123456789`.
   - For a **group**: add the bot to the group, send a message there, and look for a negative id like `-1001234567890`.
4. Put the IDs in `.env`:
   - `TELEGRAM_SALES_CHAT_ID`: where new-lead messages and daily reports go.
   - `TELEGRAM_OPS_CHAT_ID`: where error alerts go. This can be the same chat.
5. Run `docker compose up -d` so n8n picks up the IDs.

The bot token is a secret: anyone who has it can post as your bot. If it leaks, send `/revoke` to BotFather.

## 5. Webhook API key

`WEBHOOK_API_KEY` in `.env` is turned into the **LeadFlow Webhook API Key** credential (header name `X-API-Key`). Every client that posts leads must send:

```
X-API-Key: <your key>
```

To rotate the key: change it in `.env`, run `node scripts/setup-credentials.mjs` again (it overwrites the credential with the same ID), then update your clients.

## 6. Optional: Google Forms as a lead source

You can keep the webhook as the single entry point and have Google Forms post to it.

1. Create a Form with questions: Full name, Email, Phone, Company, Service interest, Budget range, Message.
2. Open **⋮ → Script editor** and paste:

   ```javascript
   // Runs on every form submission and forwards it to LeadFlow.
   const WEBHOOK_URL = 'https://<your-public-url>/webhook/leadflow/lead';
   const API_KEY = PropertiesService.getScriptProperties().getProperty('LEADFLOW_API_KEY');

   function onFormSubmit(e) {
     const a = {};
     e.response.getItemResponses().forEach(r => a[r.getItem().getTitle()] = r.getResponse());
     const payload = {
       submission_id: 'gform-' + e.response.getId(),   // stable id → safe retries
       full_name: a['Full name'], email: a['Email'], phone: a['Phone'] || '',
       company: a['Company'] || '', service_interest: a['Service interest'],
       budget_range: a['Budget range'] || '', message: a['Message'],
       source: 'google_form', submitted_at: e.response.getTimestamp().toISOString(),
     };
     UrlFetchApp.fetch(WEBHOOK_URL, {
       method: 'post', contentType: 'application/json', payload: JSON.stringify(payload),
       headers: { 'X-API-Key': API_KEY }, muteHttpExceptions: true,
     });
   }
   ```

3. Under **Project Settings → Script properties**, add `LEADFLOW_API_KEY`. Don't paste the key into the code.
4. Under **Triggers → Add trigger**, choose `onFormSubmit`, *From form*, *On form submit*.

> Google's servers can't reach `localhost`. This option needs the webhook to be reachable from the internet. See [security.md § Exposing the webhook](security.md#exposing-the-webhook-publicly-optional). For a purely local demo, use the `curl` examples instead.
