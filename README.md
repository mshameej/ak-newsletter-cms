# AK Newsletter CMS

A small web portal where the communications team writes each quarter's employee newsletter,
reviews it, and publishes it. Publishing sends the newsletter **as an HTML email** (the content
is in the email body, not a PDF attachment) and adds it to a browsable archive.

## Workflow

1. **Create content** for a quarter (one per quarter, e.g. Q4 2026) and pick a **cover template**.
   Optionally upload a designed **PDF**: every page is converted to an image and shown **inside
   the email body**, one after another (nothing is attached; the PDF's text is also put in the
   plain-text version). PDFs up to 25 MB and 30 pages.
2. **Edit** (Editor): choose the cover template, fill in the headline, sub-headline, cover image
   and introduction, then add stories. **+ Add story** opens the story templates; each template
   shows only the fields it needs. Stories can be reordered or switched to another template.
3. **Preview** the exact email in the portal and **send a test** to yourself.
4. **Send for approval** (Editor, with an optional note). Every Management (Approver) user gets an
   email with the full preview and a **Review & approve** link. The content is locked while it waits.
5. **Approve** or **Request changes** (Management, with a comment). The editor is emailed either way.
   Changes requested → the editor edits and sends it again.
6. **Publish** (Editor, only once approved). Publishing locks the content, emails it to all
   employees, and puts it in the archive at `/newsletter`. Editing approved content clears the
   approval, so it must be approved again.
7. Track delivery in **Send history**; every workflow step (who, when, comments) is kept in the
   content's **Approval history**.

```
Draft ──send for approval──▶ Awaiting approval ──approve──▶ Approved ──publish──▶ Published
  ▲                               │
  └──── Changes requested ◀───────┘ (request changes, with a comment)
```

## Roles

| Role | Can do |
|---|---|
| Editor | Create and edit content, send test emails, send for approval, publish once approved, re-send |
| Management (Approver) | Preview content sent for approval, approve it or request changes with a comment. Cannot edit or publish |
| Administrator | Everything (including approving), plus manage users, recipients and settings |

Approval requests go to every active Management (Approver) user; if there are none, to Administrators.
Databases from earlier versions are upgraded automatically: Publisher users become Editors.

## Templates

| Cover templates | |
|---|---|
| Classic crimson | Crimson cover with the logo, headline and a rounded photo |
| Photo first | Full-width photo on top, headline on white below |
| Clean white | Light and centred: crimson logo, gold rule, crimson headline |
| Split panel | Headline on crimson beside the photo (stacks on phones) |
| Celebration | Warm gold cover for awards, winners and milestones |
| Leadership message | Crimson cover, then a message with the leader's photo, name and title |

| Story templates | |
|---|---|
| Feature story | Photo across the top, then the text and a button |
| Photo beside text | Compact card with the photo on the left |
| Employee spotlight | Round portrait, name, role & department, centred |
| Event / date | Calendar date block with date, time and location |
| Highlight | Crimson card for big news, reminders or key numbers |
| Quote | Pull quote with the person's name, title and headshot |

Template definitions (names and editor fields) are in `src/templates.js`; their designs are in
`src/emailTemplate.js`. The preview pictures in the editor are `public/img/templates/*.jpg`.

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
src/views.js            portal pages (incl. who-can-do-what for the approval workflow)
src/templates.js        the cover and story templates offered in the editor
src/db.js               SQLite schema, upgrades, settings, approval history
public/js/editor.js     the issue editor (stories, rich text, image upload)
```

## Design

The email uses a "magazine card" layout: a dark cover with the issue title over the cover
photo, a numbered "In this issue" list, and each story in its own rounded card on a soft grey
page, built from the cover and story templates above.
Headings use Poppins (falls back to Segoe UI/Arial, e.g. in Outlook for Windows, where rounded
corners and the cover gradient also show as square corners and a solid colour).
The AK logo (`public/img/ak-logo-white.png` on the email cover, `ak-logo-crimson.png` in the portal,
`ak-logo-black.png` for white backgrounds) and its colours are the defaults: crimson `#A0201F`
(with a darker maroon for the cover gradient) and gold `#C9A46B`. Both can be changed in **Settings**. Layout changes go in `src/emailTemplate.js`.
