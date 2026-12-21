# Team Midlife Crisis

Static site for [joinmidlifecrisis.com](https://joinmidlifecrisis.com).

## Cloudflare Pages

Deploy with no build step:

- **Build command:** none
- **Build output directory:** `/`

Pages serves the repository root as the site. HTML files are available at both the `.html` path and the extensionless path used in the navigation (`/story`, `/privacy`, `/solstice-ride`, `/winter-season`).

## Site structure

| URL | File |
| --- | --- |
| `/` | `index.html` |
| `/team.html` | `team.html` |
| `/story.html` | `story.html` |
| `/solstice-ride.html` | `solstice-ride.html` |
| `/privacy.html` | `privacy.html` |
| `/winter-season/` | `winter-season/index.html` |
| `/morning-coffee/` | `morning-coffee/index.html` |
| `/wind-down/` | `wind-down/index.html` |
| `/guides/morning-coffee-upgrade/` | placeholder for the Morning Coffee Upgrade guide |
| `/guides/wind-down-playbook/` | placeholder for the Wind Down Playbook |
| `/api/subscribe` | `functions/api/subscribe.js` (Cloudflare Pages Function) |
| `/assets/*` | images and SVGs in `assets/` |
| favicons | `favicon.ico`, `favicon.svg`, `apple-touch-icon.png` |

## Checkout and forms

- **Stripe:** $297 one-time checkout, with Klarna and Affirm available at checkout (`https://buy.stripe.com/9B6eVd6xpb9b7Dz5YI6sw01`).
- **Forms:** the homepage interest form and the winter camp form post through FormSubmit and email `brockscannon@gmail.com`. The morning coffee and wind-down pages do not. They post to `/api/subscribe`.

## Lead magnets

`/morning-coffee/` and `/wind-down/` collect an email for a free guide. Both subscribe the person to the **Team Midlife Crisis** Beehiiv publication (`pub_4a1d485d-a22b-4937-974f-182d7c9f50d1`) and then add subscriber tags:

| Page | Tags |
| --- | --- |
| `/morning-coffee/` | `morning` and `magnet` |
| `/wind-down/` | `evening` and `magnet` |

Those three tags already exist on that publication. This repo does not create a second Beehiiv list, a newsletter list, a form, or an automation. Sisters Scoop and Kit Check are not used.

The Pages Function reads `BEEHIIV_API_KEY` from the Cloudflare environment. The key is not in this repo, and it is not in the page JavaScript. Until the secret is set on the Pages project, the form says signup is not available and does not save the address anywhere else.

Beehiiv's create-subscription call does not accept tags. The function creates the free subscription, then calls `POST /v2/publications/{publicationId}/subscriptions/{subscriptionId}/tags`.

After a successful signup the page links to a placeholder guide. The finished files are not in the repo yet. Look for `MUSE:HEADLINE`, `MUSE:SUBHEAD`, `MUSE:BULLETS`, and `MUSE:GUIDE` in the new HTML.

### Setup still required

1. In Beehiiv, open **Team Midlife Crisis** (not Sisters Scoop). Create an API key with `subscriptions:write`. Add `subscriptions:read` as well so the function can confirm the tags after it writes them. A write-only key can still add tags; it just cannot read them back.
2. In the Cloudflare Pages project for joinmidlifecrisis.com, add an encrypted variable named `BEEHIIV_API_KEY` for Production (and Preview, if a preview should be allowed to write to the live list). Do not put the key in git.
3. Deploy through the git-connected Pages project, or with Wrangler. A dashboard drag-and-drop of the HTML does not run `functions/`.
4. Optional, and not done here: a Beehiiv automation that sends the guide when the `magnet` tag is added, with a condition for `morning` or `evening`. The page itself is the delivery until that exists. The publication welcome drip is unchanged. This function does not pass `automation_ids`, and `send_welcome_email` is false.

### How to check a test signup

Use your own email on `/morning-coffee/` or `/wind-down/` after the key is set. In Beehiiv, open Team Midlife Crisis, then Subscribers, and search that email. Expect status active. Double opt-in is off on the publication, and the function also sends `double_opt_override: "off"`. Expect tags `morning` or `evening`, plus `magnet`. For a new address, the profile should show `utm_source` `magnet`, `utm_medium` `landing-page`, and `utm_campaign` `morning-coffee` or `wind-down`. The channel will be `api`, because the subscription was created by the API. An address that was already on the list keeps its original acquisition source. The tags are still added. The First Name custom field key sent is `first_name`. Confirm that value on the subscriber. If it is blank, Beehiiv ignored the field name and the rest of the signup still counts.
