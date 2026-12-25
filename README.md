# DHN ⇄ GMO रेल अलर्ट (Hindi Notifications · Real-Time Watcher · Single-Chat WhatsApp)

A free, zero-dependency Node.js web app built for daily commuting between **Dhanbad Jn (`DHN`)** and **NSC Bose J Gomoh (`GMO`)** on an **8:00 AM – 2:00 PM** shift.

## Key Features
- **Hindi-only notifications** with Hindi train names and concise messages:
  - Normal day: `63541 आसनसोल–गोमोह मेमू पकड़ें` · `धनबाद से 06:28 बजे (PF 3) · गोमोह ~07:10 बजे`
  - Switch needed: `63541 के बजाय 13305 पकड़ें` · `धनबाद–सासाराम इंटरसिटी · ... कारण: 63541 65 मिनट लेट है...`
- **Single-chat multi-recipient WhatsApp:** all daily alerts and live change updates come from the same sender number, so every message stays in **one continuous WhatsApp chat**. Start with only your number; add your father's number later in **Settings → WhatsApp**.
- **24×7 Smart Real-Time Change Watcher:** polls live status during active commute windows (`04:45–07:30` and `13:30–16:45` IST) and notifies **immediately** in Hindi if the train you're supposed to board changes, cancels, diverts, changes platform (`PF 3 → PF 5`), or shifts delay by ≥ 10 min. Stops automatically once no train remains for the leg today.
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
   - `TELEGRAM_CHAT_ID=123456789`
   - `WHATSAPP_MODE=disabled` (or `callmebot` / `meta` if using WhatsApp)
   *(Because these are stored in environment variables, nothing is lost even if the free container restarts.)*
4. Render's free web tier sleeps after 15 minutes of inactivity. Set up a free 10-minute ping on **cron-job.org** or **UptimeRobot** pointing at `https://<your-app>.onrender.com/api/health` so your server stays awake **24×7**!
