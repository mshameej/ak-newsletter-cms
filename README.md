# AK Newsletter CMS

A small web portal where the communications team writes each quarter's employee newsletter,
reviews it, and publishes it. Publishing sends the newsletter **as an HTML email** (the content
is in the email body, not a PDF attachment) and adds it to a browsable archive.

## Workflow

1. **Create content** for a quarter (one per quarter, e.g. Q4 2026). Optionally upload a
   designed **PDF**: every page is converted to an image and shown **inside the email body**,
   one after another (nothing is attached; the PDF's text is also put in the plain-text version).
   PDFs up to 25 MB and 30 pages.
2. **Edit**: cover headline, sub-headline, cover image, introduction, and any number of stories.
   Each story has a label, heading, image, rich text, an optional button, and a layout:
   *Standard*, *Image beside text* or *Highlight box*. Stories can be reordered.
3. **Preview** the exact email in the portal and **send a test** to yourself or reviewers.
4. **Submit for review** (Editors) → **Publish** (Publishers/Admins). Publishing locks the issue,
   emails it to all employees, and puts it in the archive at `/newsletter`.
5. Track delivery in **Send history** (sent / failed counts, errors). Publishers can re-send.

## Roles

| Role | Can do |
|---|---|
| Editor | Create/edit drafts, upload images, send test emails, submit for review |
| Publisher | Everything an Editor can, plus publish to all employees, re-send, delete drafts |
| Administrator | Everything, plus manage users, recipients and settings (branding, sender, audience) |

## Who receives it

Set in **Settings → Delivery**:

- **Distribution list** (recommended): one email to an all-staff address such as
  `all-employees@company.com` (an Exchange/Microsoft 365 or Google Workspace group). Membership
  stays in sync with HR/IT automatically.
- **Recipient list**: one email per person from **Recipients**, imported from a CSV
  (`email,name,department`), e.g. an HR export. "Full refresh" deactivates leavers.

## Run it

Requires Node.js 22.13+ (uses the built-in SQLite; no database server needed).

```bash
npm install
cp .env.example .env   # then edit
npm start
```

Sign in with `ADMIN_EMAIL` / `ADMIN_PASSWORD` from `.env` (defaults `admin@example.com` /
`ChangeMe123!`) and change the password from the account page.

Without `SMTP_HOST` the portal does not send anything: each email is saved to `outbox/` as an
`.eml` file you can open in Outlook or Apple Mail to check it.

## Going live: checklist

- **SMTP relay**: Microsoft 365 (`smtp.office365.com:587` with a licensed sender mailbox, or a
  connector), Google Workspace SMTP relay, or a provider such as SendGrid/Amazon SES. Set
  `MAIL_FROM` to a mailbox allowed to send to the distribution list. Ask IT to allow the sender
  to post to the all-staff list (these are often restricted), and to configure SPF/DKIM for it.
- **PUBLIC_URL** must be an address employees can open, because email images and the
  "View in browser" link point to it. If people read mail off-VPN and the portal is
  intranet-only, set `EMBED_IMAGES=true` to carry the images inside the email.
- Put it behind HTTPS (reverse proxy such as IIS, nginx or a load balancer) and set a long
  random `SESSION_SECRET`.
- Back up the `data/` (database) and `uploads/` (images) folders.
- `ARCHIVE_PUBLIC=false` makes the archive and web versions require a CMS login.

## Project layout

```
server.js               routes: auth, issues, publishing, admin, archive
src/emailTemplate.js    the newsletter design (table-based HTML for Outlook/Gmail/mobile)
src/mailer.js           SMTP / outbox delivery, background sending, send tracking
src/views.js            portal pages
src/db.js               SQLite schema and settings
public/js/editor.js     the issue editor (stories, rich text, image upload)
```

## Design

The email uses a "magazine card" layout: a dark cover with the issue title over the cover
photo, a numbered "In this issue" list, and each story in its own rounded card on a soft grey
page. Story layouts: Standard (photo on top), Image beside text, Highlight (dark card) and Quote.
Headings use Poppins (falls back to Segoe UI/Arial, e.g. in Outlook for Windows, where rounded
corners and the cover gradient also show as square corners and a solid colour).
The AK logo (`public/img/ak-logo-white.png` on the email cover, `ak-logo-crimson.png` in the portal,
`ak-logo-black.png` for white backgrounds) and its colours are the defaults: crimson `#A0201F`
(with a darker maroon for the cover gradient) and gold `#C9A46B`. Both can be changed in **Settings**. Layout changes go in `src/emailTemplate.js`.
