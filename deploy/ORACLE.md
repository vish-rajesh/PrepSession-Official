# Hosting PrepSession on Oracle Cloud (free)

Oracle's "Always Free" tier gives you a small server at no cost, with a
permanent disk for the database. You click through the Oracle and domain
steps; `deploy/server-setup.sh` does everything on the server.

**You'll need:** about 45 minutes, a credit/debit card (Oracle uses it to verify
you're a real person; Always Free resources don't charge it), and your API keys.

---

## 1. Create the Oracle account

1. Go to **oracle.com/cloud/free** → *Start for free*.
2. **Home region:** pick one close to your users. You can't change it later,
   and Always Free servers only run in your home region.
3. Finish sign-up (card verification). It can take a few minutes to activate.

## 2. Create the server

In the Oracle console: **☰ → Compute → Instances → Create instance**.

| Setting | Choose |
|---|---|
| Name | `prepsession` |
| Image | **Canonical Ubuntu 24.04** (*Change image* → Ubuntu) |
| Shape | *Change shape* → **Ampere → VM.Standard.A1.Flex**, **1 OCPU, 6 GB memory** (shows "Always Free-eligible") |
| Networking | *Create new virtual cloud network* and *public subnet*; **Assign a public IPv4 address: Yes** |
| SSH keys | **Generate a key pair for me** → **Save private key** (keep this file safe) |

Click **Create**. When it says *Running*, copy the **Public IP address**.

> **"Out of capacity" error?** Free Ampere servers are popular. Try another
> *Availability domain* in the Placement section, try again later, or pick
> shape **VM.Standard.E2.1.Micro** (AMD, also Always Free; smaller but fine to
> start; the script adds swap memory for it).

## 3. Open the web ports in Oracle's network

Oracle blocks web traffic by default at the network level, in addition to the
server's own firewall (which the script opens).

1. On the instance page, click the **Subnet** link → **Security Lists** →
   the default security list → **Add Ingress Rules**.
2. Add a rule: Source CIDR `0.0.0.0/0`, IP protocol **TCP**, Destination port **80**.
3. Add another rule, the same but port **443**.

## 4. Point a domain at the server

HTTPS needs a domain name (the microphone, Spotify sign-in and secure logins
need HTTPS). Pick one:

- **Free:** **duckdns.org**: sign in, create a subdomain (e.g. `prepsession`
  → `prepsession.duckdns.org`), paste the server's public IP, *update ip*.
- **Your own domain** (~$10/year at Cloudflare, Porkbun, Namecheap; students
  can often get one free for a year with the GitHub Student Developer Pack):
  add an **A record** for the domain (or a subdomain) → the server's public IP.
  On Cloudflare, set it to **DNS only** (grey cloud), not proxied.

> **Email note:** to email *anyone* (sign-up verification, password resets),
> Resend needs a domain you can add DNS records to, so a DuckDNS name only
> lets emails reach your own Resend account address. With your own domain,
> verify it at **resend.com/domains**, then use an address on it as the
> "send emails from" answer below.

## 5. Connect to the server

On your Mac, in Terminal (replace the key file name and IP):

```sh
mv ~/Downloads/ssh-key-*.key ~/.ssh/oracle-prepsession.key
chmod 600 ~/.ssh/oracle-prepsession.key
ssh -i ~/.ssh/oracle-prepsession.key ubuntu@YOUR_SERVER_IP
```

Type `yes` the first time. You're in when the prompt says `ubuntu@prepsession`.
Type `exit` to come back to your Mac.

## 6. Run the setup script

From your Mac, in the PrepSession project folder, copy the script up:

```sh
scp -i ~/.ssh/oracle-prepsession.key deploy/server-setup.sh ubuntu@YOUR_SERVER_IP:
```

Then connect (step 5) and run it:

```sh
sudo bash server-setup.sh
```

It asks for:

- your **domain** and **email**
- the **GitHub repo** (press Enter for the default)
- your **Gemini**, **ElevenLabs** and **Resend** keys (typing is hidden;
  they're saved only on the server, in `/var/www/prepsession/config.local.php`)

**Deploy key step:** because the repo is private, the script prints a key
that starts with `ssh-ed25519`. Copy the whole line, open the repo on GitHub →
**Settings → Deploy keys → Add deploy key**, paste it (leave *Allow write
access* unticked), save, then press Enter in the terminal.

The script then installs everything, downloads the app, gets the HTTPS
certificate and checks the site. It ends with your site's address.

## 7. Check it works

1. Open `https://your-domain`. The landing page should load.
2. Sign up (with your Resend account email if you're still on
   `onboarding@resend.dev`) and click the link in the verification email.
3. Create a deck from some notes to check Gemini.
4. Optional: in the Spotify dashboard add the redirect URI
   `https://your-domain/spotify_callback.php`.

## Day to day

| To… | Run on the server |
|---|---|
| Put new code live (after `git push`) | `sudo prepsession-update` |
| Change a key or setting | `sudo nano /var/www/prepsession/config.local.php`, then `sudo systemctl reload php*-fpm` |
| See errors | `sudo tail -f /var/log/nginx/error.log` |
| Backups | Automatic, daily, last 14 days in `/var/backups/prepsession/` |

HTTPS certificates renew automatically, and Ubuntu installs security updates
automatically.

## Keeping it free

- Only use resources marked **Always Free-eligible**.
- Oracle may reclaim Always Free servers that sit nearly idle for a week. If
  that's a worry, upgrading the account to *Pay As You Go* stops it. Always
  Free resources stay free, but add a **budget alert** (Billing → Budgets,
  e.g. $1) so you'd hear about any charge.
- Download a backup now and then:
  `scp -i ~/.ssh/oracle-prepsession.key "ubuntu@YOUR_SERVER_IP:/var/backups/prepsession/*" .`

## Troubleshooting

| Problem | Fix |
|---|---|
| Site doesn't load at all | Step 3 (security list ports 80/443) is the usual cause. |
| Certificate failed | The domain must point at the server's IP first (`ping your-domain` shows the IP). Then run the `sudo certbot ...` line the script printed. |
| "Permission denied (publickey)" on ssh | Wrong key file or user; it's `ubuntu@` with `-i ~/.ssh/oracle-prepsession.key`. |
| Deploy key keeps failing | Make sure you pasted the whole `ssh-ed25519 ...` line into *this* repo's Deploy keys. |
| No verification emails | Check the Resend key, and that you're sending to your own address until your domain is verified. Errors show in the nginx error log. |
| AI says unavailable | Check `GEMINI_API_KEY` in `config.local.php`, then reload PHP. |
