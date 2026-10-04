# Hosting PrepSession on Azure for Students (free, no card)

Azure for Students gives you **$100 of credit a year** (renewable while you're a
student) plus some services free for 12 months, with **no credit card**. With no
card on file you can't be billed: if the credit ever runs out, things just pause.
A small server for PrepSession uses only a few dollars of credit a month, often less.

You click through the Azure steps; `deploy/server-setup.sh` does everything on
the server. About 40 minutes.

---

## 1. Activate Azure for Students

1. Go to **azure.microsoft.com/free/students** → **Start free**.
2. Sign in with (or create) a Microsoft account, then verify with your **school
   email**. No card is asked for.
3. When it's done you land in the Azure portal (**portal.azure.com**).

## 2. Create the server

In the portal search bar type **Virtual machines** → **Create → Azure virtual machine**.

**Basics tab**

| Setting | Choose |
|---|---|
| Subscription | **Azure for Students** |
| Resource group | *Create new* → `prepsession` |
| Virtual machine name | `prepsession` |
| Region | One near your users. If it says the region isn't allowed for your subscription, pick another. |
| Availability options | No infrastructure redundancy required |
| Security type | Standard |
| Image | **Ubuntu Server 24.04 LTS - x64 Gen2** |
| Size | *See all sizes* → **B1s** (look for the *free services eligible* tag; B2ats v2 or B2pts v2 are fine too if tagged) |
| Authentication type | **SSH public key** |
| Username | `azureuser` |
| SSH public key source | Generate new key pair, key pair name `prepsession-key` |
| Public inbound ports | **Allow selected ports** → tick **HTTP (80)**, **HTTPS (443)**, **SSH (22)** |

**Disks tab:** OS disk type **Standard SSD** is plenty.

**Management tab:** make sure **Auto-shutdown** is **off** (otherwise the site
goes down every evening).

Click **Review + create → Create**. When asked, click **Download private key
and create resource** and keep the `.pem` file safe. It's your only way in.

## 3. Give the server a free web address

When the deployment finishes, click **Go to resource**.

1. Next to **DNS name**, click **Not configured** (or open the **Public IP
   address** link → **Configuration**).
2. **DNS name label:** type a name, e.g. `prepsession`. You get an address like
   `prepsession.eastus.cloudapp.azure.com` (the middle part is your region).
3. While you're on that page, make sure **Assignment** is **Static** so the IP
   never changes. **Save**.

Write down the full address; the script asks for it.

> **Email note:** to email *anyone* (sign-up verification, password resets),
> Resend needs a domain you can add DNS records to, and the free
> `cloudapp.azure.com` address can't do that. Until you have your own domain,
> emails only reach your own Resend account address. Later you can buy a
> domain (~$10/year; students can often get one free for a year with the
> GitHub Student Developer Pack), point it at the server's IP, verify it at
> **resend.com/domains**, and rerun the script with the new domain.

## 4. Connect to the server

On your Mac, in Terminal:

```sh
mv ~/Downloads/prepsession-key.pem ~/.ssh/
chmod 600 ~/.ssh/prepsession-key.pem
ssh -i ~/.ssh/prepsession-key.pem azureuser@YOUR_ADDRESS
```

(`YOUR_ADDRESS` is the `...cloudapp.azure.com` name from step 3, or the public IP.)
Type `yes` the first time. You're in when the prompt says `azureuser@prepsession`.
Type `exit` to come back to your Mac.

## 5. Run the setup script

From your Mac, in the PrepSession project folder, copy the script up:

```sh
scp -i ~/.ssh/prepsession-key.pem deploy/server-setup.sh azureuser@YOUR_ADDRESS:
```

Then connect (step 4) and run it:

```sh
sudo bash server-setup.sh
```

It asks for:

- your **domain**: the `...cloudapp.azure.com` address from step 3
- your **email** (for the HTTPS certificate, and it makes you the guestbook admin)
- the **GitHub repo** (press Enter for the default)
- your **Gemini**, **ElevenLabs** and **Resend** keys. Typing is hidden; they're
  saved only on the server, in `/var/www/prepsession/config.local.php`.
- "Send emails from": press Enter (keeps `onboarding@resend.dev`) until you have
  your own verified domain

**Deploy key step:** the repo is private, so the script prints a key starting
with `ssh-ed25519`. Copy the whole line, open the repo on GitHub → **Settings →
Deploy keys → Add deploy key**, paste it (leave *Allow write access* unticked),
save, then press Enter in the terminal.

The script installs everything (a few minutes), downloads the app, gets the
HTTPS certificate and checks the site. It ends by printing your site's address.

## 6. Check it works

1. Open `https://YOUR_ADDRESS`. The landing page should load with the padlock.
2. Sign up **with your Resend account email** and click the link in the
   verification email.
3. Create a deck from some notes to check Gemini.
4. Optional: in the Spotify dashboard add the redirect URI
   `https://YOUR_ADDRESS/spotify_callback.php`.

## Day to day

| To… | Run on the server |
|---|---|
| Put new code live (after `git push`) | `sudo prepsession-update` |
| Change a key or setting | `sudo nano /var/www/prepsession/config.local.php`, then `sudo systemctl reload php*-fpm` |
| See errors | `sudo tail -f /var/log/nginx/error.log` |
| Download backups | from your Mac: `scp -i ~/.ssh/prepsession-key.pem "azureuser@YOUR_ADDRESS:/var/backups/prepsession/*" .` |

Backups run daily (last 14 days kept). HTTPS renews itself, and Ubuntu installs
security updates automatically.

## Keeping an eye on credit

- Portal → **Subscriptions → Azure for Students** shows credit left; **Cost
  Management** shows what's using it. Check after the first day or two.
- Don't **Stop** the VM to "save money" unless you mean to take the site down.
  And if you do, use **Stop** in the portal (not just `shutdown` in the
  terminal), or it keeps billing.
- The credit renews each year while you're a student. When you graduate,
  Azure offers to switch to pay-as-you-go; at that point it needs a card, or
  you move the site (the database is one file in `/var/lib/prepsession`).

## Troubleshooting

| Problem | Fix |
|---|---|
| Site doesn't load | VM → **Networking** (Network settings): there must be inbound rules allowing ports **80** and **443**. Add them if missing. |
| Certificate failed | The DNS name label (step 3) must be saved first. Then run the `sudo certbot ...` line the script printed. |
| "Permission denied (publickey)" | Use `azureuser@` and `-i ~/.ssh/prepsession-key.pem`, and check `chmod 600` on the key. |
| "Region not allowed" / size unavailable | Student subscriptions are limited to some regions; try another region, or B2ats v2. |
| Deploy key keeps failing | Paste the whole `ssh-ed25519 ...` line into *this* repo's Deploy keys. |
| No verification emails | Until your own domain is verified in Resend, only your Resend account email receives them. Errors show in the nginx error log. |
| AI says unavailable | Check `GEMINI_API_KEY` in `config.local.php`, then reload PHP. |
