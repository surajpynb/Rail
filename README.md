# DHN ⇄ GMO रेल अलर्ट (Hindi Notifications · Real-Time Watcher · Critical Route News)

A free, zero-dependency Node.js web app built for daily commuting between **Dhanbad Jn (`DHN`)** and **NSC Bose J Gomoh (`GMO`)** on an **8:00 AM – 2:00 PM** shift.

## Key Features
- **Hindi-only notifications** with Hindi train names and concise messages:
  - Normal day: `63541 आसनसोल–गोमोह मेमू पकड़ें (PF 3)` · `धनबाद से 06:11 बजे · PF 3 · गोमोह ~06:50 बजे`
  - Switch needed: `63541 के बजाय 13305 पकड़ें (PF 2)` · `... कारण: 63541 65 मिनट लेट है (अब 07:16 बजे चलेगी)` · `63541 अभी: धनबाद से ~07:16 बजे चलेगी (65 मि. लेट)`
  - **Morning cutoff rule:** only recommends trains that can reach GMO before the 08:00 shift (07:55 with the 5-minute arrival buffer). After-8 trains like `13553` / `13319` are never recommended; if no train qualifies, the alert clearly advises taking the road instead. Delays are always shown clearly, and transient Telegram delivery failures are retried automatically so delay/platform updates are not silently lost.
  - Telegram marker follows travel direction: `🚆 DHN-GMO` for morning and `🚆 GMO-DHN` for afternoon alerts (bidirectional route-news keeps `🚆 DHN-GMO`).
  - Clean Telegram layout with inline buttons: route-news alerts show **“पूरी खबर पढ़ें”** (source link) and **“ऐप खोलें”**; train alerts show **“ऐप खोलें”**. Long raw URLs are no longer dumped into the message text. The app link uses `PUBLIC_BASE_URL` (or Render's automatic `RENDER_EXTERNAL_URL`).
- **Single-chat multi-recipient WhatsApp:** all daily alerts and live change updates come from the same sender number, so every message stays in **one continuous WhatsApp chat**. Start with only your number; add your father's number later in **Settings → WhatsApp**.
- **24×7 Smart Real-Time Change Watcher:** polls live status during active commute windows (`04:45–07:30` and `13:30–16:45` IST) and notifies **immediately** in Hindi if the train you're supposed to board changes, cancels, diverts, changes platform (`PF 3 → PF 5`), or shifts delay by ≥ 10 min. Stops automatically once no train remains for the leg today. The primary 05:05 / 13:50 alert now has a catch-up window: if the free server was asleep, restarting, or mid-deploy at the exact check minute, it is sent once later inside the same commute window instead of being silently skipped.
- **Critical DHN ⇄ GMO Route-News Alerts (free, Hindi only, no AI):** monitors Google News RSS (Hindi) every 15 min (with automatic Bing News RSS fallback if Google rate-limits cloud IPs) for very critical route-specific rail news — accidents/derailments, track or asset damage, floods/landslides, train cancellations/route diversions/`मेगा ब्लॉक`, major disruptions, and rail-disrupting protests/strikes. Alerts go to the same Telegram chats (and browser/history) with the `🚆 DHN-GMO` marker, **only near travel time** (`04:45–07:30` and `13:30–16:45` IST); stories found outside those windows stay pending (never a midnight ping) and alert at the next window if still fresh. Routine announcements, special/new trains, schemes/quotas, crime/drugs, sports, recruitment, entertainment, personal or road incidents, planned bridge demolitions, and mock drills are filtered out. Only fresh stories (≤ 24h), max 3 per poll, with cross-source duplicate suppression; the first successful poll seeds silently so old news is never flooded.
- **Auto Dual-Key Free Quota (up to 1,000 req/month):**
  - 1 free key (`railcore.tech` or `railradar.in`) = **500 req/month** (~20 min live polling during commute windows).
  - Both free keys with **Auto Dual-Key** = **1,000 req/month** with automatic failover (~10 min live polling during commute windows).

## Run Locally

```bash
npm start
```

Open **http://127.0.0.1:3000**. Run tests anytime with `npm test`.

## Setting Up Alerts (No Device Linking)

### Option A: Telegram Private Bot (recommended — free, separate chat, no device linking)
1. In Telegram, open **@BotFather** → send `/newbot` → follow prompts → copy the **bot token**.
2. Send your new bot any message (e.g. `hi`).
3. Open `https://api.telegram.org/bot<TOKEN>/getUpdates` in a browser and copy `result[0].message.chat.id` (your Chat ID).
4. In **Settings → Telegram**, enable Telegram, paste the token and Chat ID(s) (comma-separated for multiple people), save, and click **Send Test Hindi Telegram**.
5. For 24×7 hosting, set `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID` env vars.

### Option B: CallMeBot WhatsApp Bot (free, separate chat from CallMeBot, no device linking)
1. Save the CallMeBot WhatsApp bot contact on your phone (from `callmebot.com/blog/free-api-whatsapp-messages/`).
2. Send its one-time activation message on WhatsApp; it replies with your personal **API key**.
3. Open **Settings → WhatsApp**, choose **CallMeBot**, add your number (`+91XXXXXXXXXX`) and API key, save, and click **Send Test Hindi WhatsApp**.
4. Repeat on your father's phone later and add him as a second recipient with his own key.

### Option C: Meta WhatsApp Cloud API (official business sender — no device linking)
- Messages come from your own dedicated business number, not your personal WhatsApp.
- Offers 1,000 free service messages/month inside a 24h user-initiated window; proactive outbound alerts outside 24h require an approved Hindi utility template (note: Meta bills utility templates per message).
- Set `Phone Number ID`, `Access Token`, and optional `Template Name` (`hi`) in **Settings → WhatsApp**.

### Avoid: Green API (links your WhatsApp device)
Green API works via WhatsApp Web linked-device pairing: it mirrors your personal chats and sends alerts from your own number into your **"Message Yourself"** chat. If you care about privacy and want a separate chat, use Telegram or CallMeBot instead.

## Legacy WhatsApp Setup Notes

### Green API Developer Plan (free, up to 3 chats)
1. Create a free account at **green-api.com** and create a **Developer** instance (free, allows up to 3 chats — plenty for you + your father).
2. Scan the QR code once in the Green API console from your phone (**WhatsApp → Linked Devices**).
3. Copy `apiUrl`, `idInstance`, and `apiTokenInstance` into **Settings → WhatsApp → Green API**.
4. Add **only your number** (`+91XXXXXXXXXX`), save, and click **Send Test Hindi WhatsApp**.
5. Later, add your father's number as a second recipient in the same list (stays under the 3-chat free limit).

## Making It Live 24×7 for Free (Deploy to Render)

A ready-to-use [Dockerfile](Dockerfile) and [render.yaml](render.yaml) are included:

1. Push this folder to a **GitHub** repo (make sure `.env` and `data/` stay gitignored).
2. Create a free account on **Render.com** → **New → Blueprint** → select your repo (it picks up `render.yaml` automatically).
3. Add your secrets as Render **Environment Variables**:
   - `RAIL_PROVIDER=auto`
   - `RAILRADAR_API_KEY` (and optionally `RAILCORE_API_KEY` for 1,000 req/month)
   - `TELEGRAM_BOT_TOKEN=123456:ABC...`
   - `TELEGRAM_CHAT_ID=123456789,987654321` (comma-separated chat IDs for multiple people)
   - `WHATSAPP_MODE=disabled` (or `callmebot` / `meta` if using WhatsApp)
   - Optional Telegram app-link override: `PUBLIC_BASE_URL=https://<your-app>.onrender.com` (Render sets `RENDER_EXTERNAL_URL` automatically, so the **“ऐप खोलें”** button works without extra config)
   - Optional route-news tuning: `NEWS_WATCH_ENABLED=true` (defaults to on when Telegram is configured), `NEWS_POLL_MINUTES=15`, `NEWS_MAX_AGE_HOURS=24`, `NEWS_MAX_ALERTS_PER_POLL=3`
   *(Because these are stored in environment variables, nothing is lost even if the free container restarts. Render's free filesystem is ephemeral, so settings changed only in the browser can reset on redeploy — keep secrets and toggles in Render env vars.)*
4. Render's free web tier sleeps after 15 minutes of inactivity. Set up a free 10-minute ping on **cron-job.org** or **UptimeRobot** pointing at `https://<your-app>.onrender.com/api/health` so your server stays awake **24×7**!

## Route-News Alerts: What to Expect

- **Source:** free Google News RSS (Hindi edition, India) as primary, with automatic fallback to free Bing News RSS (Hindi) when Google returns HTTP 429/errors. No API key, no quota, no AI credits, no translation service.
- **Relevance:** headline must mention Dhanbad/`धनबाद` or Gomoh/`गोमो`/`गोमोह` **and** rail context, plus a critical category:
  - Rail accident / derailment / train fire or blast
  - Track, bridge, signal, OHE, or coach damage / flood / landslide
  - Cancellations, diversions/route changes, mega/traffic blocks, severely affected or stopped trains
  - Protests/strikes that stop rail movement (`रेल रोको`, `ट्रैक जाम`)
- **Noise excluded:** drug/crime busts, personal/road incidents, special/new train or scheme announcements, station upgrades, sports, recruitment, entertainment, politics, planned/controlled bridge demolitions, mock drills.
- **Delivery rules:** first successful poll after startup seeds silently; only newer fresh stories alert; duplicate stories across sources are suppressed via article IDs + title-token similarity; up to 3 alerts per poll (oldest first, remainder waits for the next poll). Delivery happens **only inside the configured commute travel windows** (`watchStart`/`watchEnd` for morning and afternoon, defaults `04:45–07:30` and `13:30–16:45` IST). Stories discovered outside those windows are not marked seen — they stay pending and drain at the next window if still within `NEWS_MAX_AGE_HOURS`, so you are never woken at midnight.
- **Usual-train location in switch alerts:** live station-board location fields from RailCore (`current_station_code`, `departed_current_station`) or RailRadar live state are normalized into the Hindi alert (`63541 अभी: ...`) along with the reason and new train platform.
- **Telegram buttons:** the raw article link is sent as a tappable **“पूरी खबर पढ़ें”** inline button instead of cluttering the message body; a second **“ऐप खोलें”** button opens the dashboard. Browser history also shows a **“पूरी खबर पढ़ें”** link.
- **Testing:** click **Settings → Watcher & Rules → Send Test Route-News Alert** or call `POST /api/notify/news-test`. Check `GET /api/news/status` (lightweight) or `GET /api/dashboard` (`news` field) for last poll, seed state, totals, source stats, warnings, last error, `inTravelWindow`, travel windows, and pending count.
