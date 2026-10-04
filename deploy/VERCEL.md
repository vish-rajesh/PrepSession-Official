# Hosting PrepSession on Vercel (free)

Vercel builds the site straight from GitHub and redeploys on every push. Because
Vercel has no lasting disk, the app keeps its data in a free **Neon Postgres**
database, which you can add from inside Vercel. About 10 minutes, no card.

How it fits together (already set up in the repo):

- `vercel.json` runs PHP with the community runtime `vercel-php` and sends every
  page through `api/index.php`, which also blocks private files.
- With `DATABASE_URL` set, the app uses Postgres instead of its SQLite file
  (tables are created automatically on the first visit), and keeps logins in the
  database.
- Note uploads are limited to **4 MB** on Vercel (it caps requests near 4.5 MB).

---

## 1. Import the project

1. Go to **vercel.com** → **Sign up** → **Continue with GitHub**.
2. **Add New… → Project** → find **PrepSession-Official** → **Import**.
   (If it isn't listed, click *Adjust GitHub App Permissions* and give Vercel
   access to the repo.)
3. Framework Preset: **Other**. Leave the build and output settings empty.
4. Don't deploy yet: open **Environment Variables** first (step 2). If you
   already clicked Deploy, that's fine; add them afterwards and redeploy.

## 2. Add your keys (Environment Variables)

Add each of these (Name → Value):

| Name | Value |
|---|---|
| `APP_ENV` | `production` |
| `GEMINI_API_KEY` | your Gemini key |
| `ELEVENLABS_API_KEY` | your ElevenLabs key (optional) |
| `SMTP_HOST` | `smtp.resend.com` |
| `SMTP_PORT` | `465` |
| `SMTP_SECURE` | `ssl` |
| `SMTP_USER` | `resend` |
| `SMTP_PASS` | your Resend API key |
| `MAIL_FROM` | `onboarding@resend.dev` (until you verify your own domain in Resend) |
| `ADMIN_EMAILS` | your email (lets you moderate guestbook reviews) |

Click **Deploy**. The first build takes about a minute. It will show errors
until the database exists, which is the next step.

## 3. Add the free database

1. In your Vercel project: **Storage** tab → **Create Database** → **Neon**
   (Serverless Postgres) → **Continue**.
2. Accept the defaults (the free plan, region close to you) → **Create**.
3. **Connect** it to the PrepSession project (all environments). Vercel adds
   `DATABASE_URL` for you.
4. **Deployments** tab → the latest deployment → **⋯ → Redeploy**.

(Using a Neon account you made yourself instead? Copy its connection string
into an environment variable named `DATABASE_URL`. Use Postgres 16 or newer,
which is Neon's default.)

## 4. Check it works

1. Open the address Vercel shows (like `prepsession-official.vercel.app`).
2. Sign up **with your Resend account email**. Until your own domain is
   verified in Resend, that's the only address that receives emails. Then click
   the verification link.
3. Create a deck from a small PDF or some pasted notes to check Gemini.
4. Optional: in the Spotify dashboard add the redirect URI
   `https://your-address.vercel.app/spotify_callback.php`, and set
   `SPOTIFY_CLIENT_ID` in Vercel.

## Day to day

- **Updating the site:** `git push` to `main`. Vercel redeploys automatically.
- **Changing a key:** Settings → Environment Variables → edit → then redeploy.
- **Errors:** your project → **Logs**.
- **Your data:** in Neon's dashboard (Storage tab → *Open in Neon*), including
  backups/branches.

## Limits on the free plans

- Vercel Hobby and Neon Free are for personal, non-commercial projects.
- Pages run as serverless functions: the first visit after a quiet spell can
  take a second or two longer.
- AI requests have up to 60 seconds; very large notes may need splitting.
- Neon Free includes 0.5 GB of storage, plenty for thousands of decks.

## Troubleshooting

| Problem | Fix |
|---|---|
| "Something went wrong on our side" everywhere | The database isn't connected yet (step 3), or the deployment is older than the database: redeploy. Check **Logs** for the exact error. |
| Build fails mentioning `vercel-php` | Make sure Framework Preset is **Other** and no build/output command is set. |
| Can't log in / logged out on every page | Make sure `DATABASE_URL` is set for the environment you're using (Production), then redeploy. |
| No verification emails | Check the `SMTP_*` values and the Resend key; only your Resend account email receives mail until your domain is verified. |
| Upload says the file is too big | Vercel's limit is about 4 MB per upload; split the PDF or upload fewer pages. |
