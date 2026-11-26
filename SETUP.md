# Setting up Punjani Planner

Everything here is **free**: Cloudflare's free plan runs the app, the database and the AI.
You only do this once. Claude can do most of it for you if you give it a Cloudflare key (see the end).

You need a Mac with Terminal, and a free Cloudflare account (you already have one from the money app).

## 1. Put the app online (about 15 minutes)

> Already done: the app is live at https://punjani-planner.hershpunjani.workers.dev.
> These steps are kept for setting it up again from scratch.

1. Open **Terminal** (press Cmd + Space, type `Terminal`, press Enter).
2. Go to the project folder and install it:
   ```
   cd punjani-planner
   npm install
   ```
3. Log in to Cloudflare. A browser window opens; click **Allow**.
   ```
   npx wrangler login
   ```
4. Make the database:
   ```
   npx wrangler d1 create punjani-planner --location weur
   ```
   (`weur` puts the database in Western Europe, close to you both.)
   It prints a `database_id`. Open `wrangler.jsonc` and paste it where it says `REPLACE_WITH_YOUR_D1_ID`.
5. Set up the database tables:
   ```
   npm run db:remote
   ```
6. Make the notification keys:
   ```
   npm run vapid
   ```
   Paste the first key into `wrangler.jsonc` as `VAPID_PUBLIC_KEY`. Then run
   `npx wrangler secret put VAPID_PRIVATE_JWK` and paste the second one.
7. Put it online:
   ```
   npm run deploy
   ```
   It prints the app's address, like `https://punjani-planner.yourname.workers.dev`.
8. Make the two private setup links (use your address from step 7):
   ```
   npm run make-users -- https://punjani-planner.yourname.workers.dev
   npx wrangler d1 execute punjani-planner --remote --file scripts/users.sql
   ```
   It prints one link for Dad and one for you. **Keep them private.**

## 2. Put it on the phones

**Dad (Android, Chrome):**
1. Send Dad his link (WhatsApp is fine) and open it in **Chrome** on his phone.
2. Tap **⋮** (top right), then **Install app** (or **Add to Home screen**), then **Install**.
3. Open Punjani Planner from the new icon.
4. Tap the talk button once. When asked about the microphone, tap **Allow**.
5. Tap **Turn on** on the "Get told about new plans" card, then **Allow**.

**Hersh (iPhone, Safari):**
1. Open your link in **Safari**.
2. Tap the **Share** button, then **Add to Home Screen**, then **Add**.
3. Open it from the new icon, go to **Settings** and tap **Turn on notifications**, then **Allow**.

## 3. Show plans in your normal calendars (optional)

**Easy, view-only:** in the app, open Settings → "Your phone's calendar" → "Or use a calendar link".
Copy the link and follow the steps shown there. Plans appear in your calendar, but you change them in the app.

**Full two-way Google Calendar sync** (free, about 20 minutes, once):
1. Go to <https://console.cloud.google.com>, sign in, and create a project called `Punjani Planner`.
2. In **APIs & Services → Library**, search for **Google Calendar API** and click **Enable**.
3. In **Google Auth Platform → Branding** (or **OAuth consent screen**), choose **External**, name it `Punjani Planner` and add your email.
4. Under **Audience**, click **Publish app** so it's "In production".
   (If you leave it in "Testing", Google signs you out every 7 days.)
5. Under **Clients**, create an **OAuth client**: type **Web application**. Under **Authorised redirect URIs**, add
   `https://punjani-planner.yourname.workers.dev/google/callback` (your address).
6. Copy the **Client ID** into `wrangler.jsonc` as `GOOGLE_CLIENT_ID`. Then run these two commands, pasting the
   **Client secret** for the first and any long random text for the second:
   ```
   npx wrangler secret put GOOGLE_CLIENT_SECRET
   npx wrangler secret put STATE_SECRET
   npm run deploy
   ```
7. In the app (on each phone): **Settings → Connect Google Calendar**. Google will warn that the app "hasn't been verified".
   That's expected for a family app: tap **Advanced → Go to Punjani Planner → Continue**.

A calendar called **Punjani Planner** then appears in each Google account, with everyone's plans in it.
On your iPhone it shows in the normal Calendar app because your Google account is already there.
Plans you add to that calendar in Google come into the app within 5 minutes.

## Optional: smarter understanding with Claude

The free AI should be fine. If it struggles with Dad's Gujarati, add a Claude key (it costs pennies a month):
```
npx wrangler secret put ANTHROPIC_API_KEY
```
Remove it again with `npx wrangler secret delete ANTHROPIC_API_KEY` to go back to the free one.

## Free limits (plenty for two people)

- Cloudflare Workers: 100,000 requests a day.
- D1 database: 5 GB.
- Workers AI: 10,000 "neurons" a day, which is roughly a few hundred voice notes.

## Trying it on a computer first (no accounts needed)

```
npm install
npm run db:practice
npm run make-users
npx wrangler d1 execute punjani-planner --local -c wrangler.practice.jsonc --file scripts/users.sql
npm run dev
```
Open the printed links in Chrome. In practice mode a simple built-in reader stands in for the AI, so it understands plain
English like "dentist on Tuesday at 3pm", and the microphone always "hears" that sentence.

## Letting Claude do the setup

Create a Cloudflare API token (Cloudflare dashboard → My Profile → API Tokens → Create Token → "Edit Cloudflare Workers"
template, plus D1 edit permission) and add it through Claude's secure credential form when asked.
Never paste keys into the chat.
