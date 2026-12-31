# Launch integrations

The apps we want at launch and what stands between us and each one. The approach is decided in
[ADR-0011](adr/0011-connect-apps-through-official-mcp-servers.md). Ten Google apps, Calendly, Notion, Buffer and WordPress.com are built, read-only and for the founder's own accounts. No customer's app is connected before Phase 2 of the [roadmap](roadmap.md) is done.

**Checked on 2026-12-28** against vendor docs and the servers' public sign-in metadata. These four
vendors accepted our registration and callback address. Only Calendly has been
signed in to and read from. The others are unproven. This is not
legal advice: check the current terms of each vendor before switching it on.

## Ready to try

The server accepts apps that register themselves, or an API key. We found no approval step. Built:
Calendly, Notion, Buffer and WordPress.com. Stripe, PayPal and Wix were taken out again to stay small.

| App | Server | Sign-in | Watch out for |
| --- | --- | --- | --- |
| Calendly | `mcp.calendly.com` | Automatic registration only | Refuses read-only: an app must ask for reading and changing bookings, so read-only is up to us. Input names are not published, so we follow the API behind each tool and check them against the server. [Policy](https://developer.calendly.com/developer-policy): no replacing Calendly's own experience, and data processors need consent |
| Notion | `mcp.notion.com/mcp` | Automatic | One broad permission, so read-only is up to us |
| Stripe | `mcp.stripe.com` | Automatic, or an agent API key | [Sign-in ends after 14 days](https://docs.stripe.com/mcp). Only an agent key lasts. Other keys stop working on 2027-01-11 |
| PayPal | `mcp.paypal.com` | Automatic | Permissions include creating invoices and payments |
| Buffer | `mcp.buffer.com/mcp` | Automatic, or an API key | Can publish immediately. Limits depend on the customer's plan and are shared with their other tools |
| WordPress.com | `public-api.wordpress.com/wpcom/v2/mcp/v1` | Automatic | Self-hosted sites are different: the owner has to install the [MCP Adapter plugin](https://developer.wordpress.org/news/2026/02/from-abilities-to-ai-agents-introducing-the-wordpress-mcp-adapter/). Later |
| Wix | `mcp.wix.com/mcp` | Automatic, or an API key with account ID | One broad permission |
| Bland AI | `api.bland.ai/v1/mcp` | [Client metadata document](https://docs.bland.ai/integrations/mcp/oauth.md), or an API key | It refused automatic registration. An API key has full access, including tools that call any API method. Calls cost money |

## Ready after we register an app

We create the app once in the vendor's developer portal. We found no approval step.

| App | Server | Watch out for |
| --- | --- | --- |
| HubSpot | `mcp.hubspot.com` | [Permissions follow the available tools](https://developers.hubspot.com/docs/apps/developer-platform/build-apps/create-a-custom-mcp-connector) and what the user grants. New ones need a new sign-in |
| Canva | `mcp.canva.com/mcp` | [Usage policy](https://www.canva.dev/docs/apps/mcp/usage-policy/): background reading must be off until the owner turns it on, and brand kits may not be stored. Leave it out of the automatic review |

## Behind a flag until approved

| App | What blocks it | What we have to do |
| --- | --- | --- |
| Google Workspace | Official servers exist for all eight apps, but there is no automatic registration. Reading Gmail or all of Drive uses restricted permissions: [Google's verification and a yearly paid security assessment](https://developers.google.com/identity/protocols/oauth2/production-readiness/restricted-scope-verification) | See [Google Workspace](#google-workspace) below |
| QuickBooks Online | No hosted server we can confirm is open to us. The [official one](https://github.com/intuit/quickbooks-online-mcp-server) is open source and runs locally. Production access needs a [questionnaire](https://developer.intuit.com/app/developer/qbo/docs/go-live/publish-app/platform-requirements) and yearly review | Every AI provider that sees the data must accept [Intuit's restrictions in writing](https://developer.intuit.com/app/developer/qbo/docs/legal-agreements/intuit-terms-of-service-faq). Settle this first: it decides which models we may use |
| Square | Server is in beta and [accepts only callback addresses on its list](https://developer.squareup.com/docs/mcp). The [beta terms](https://squareup.com/us/en/legal/general/square-beta-service-terms) allow internal evaluation only | Request a listing and written permission for commercial use |
| Twilio | The server lists account tools, but [its docs](https://www.twilio.com/docs/ai/mcp) still call it read-only documentation search, in beta and without support | Ask Twilio, or use its ordinary API with a key. Texting US numbers from a regular number also needs [registration per business](https://www.twilio.com/docs/messaging/compliance/a2p-10dlc) |
| Google Business Profile | We found no official server, only an API that [needs approval](https://developers.google.com/my-business/content/prereqs). The applicant must manage a verified profile that is at least 60 days old and has a website | Apply. Replies to reviews need the owner's [specific consent](https://developers.google.com/my-business/content/policies) |

## Google Workspace

Google's [AI terms](https://workspace.google.com/terms/ai-tools) say an AI agent must reach Workspace
data through Google's own MCP servers. Google enforces this from **February 1, 2027**.

| Stage | How | Limits |
| --- | --- | --- |
| The founder's own account | Our own Google app, user type [Personal](https://support.google.com/cloud/answer/15549945) | That one account only |
| First pilots | A second Google app, user type External, in testing | 100 test users, who sign in again every 7 days |
| Customers | The same app, verified | Verification can take several weeks, then a yearly assessment |

### Set up Google for your own account

About ten minutes, once. Use the Google account you want to connect.

1. Open [Google's setup page for personal use](https://console.cloud.google.com/auth/overview/personal?apis=ws,wsmcp,tasksmcp&clientType=desktop&isAgent=true).
   It switches on the Workspace servers and makes the app.
2. Choose the client type **Desktop**, and make sure **Use this client for an AI-powered agent** is on. Without it
   Google refuses the login.
3. Put the client ID and secret in `.env` as `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`. Keep them out of chats
   and commits.
4. Run `pnpm connect gmail "Your company"`. Tick every box on Google's page. The other names are `google_calendar`,
   `google_drive`, `google_docs`, `google_sheets`, `google_slides` and `google_tasks`.

If you had connected one of these through Composio, keep `COMPOSIO_API_KEY` in `.env` while you connect again. The
old connection is then cancelled for you.

### What still goes through Composio

Google Ads, Analytics and Search Console, for the founder's own account only. Customers have to wait until Composio
confirms in writing that we may use it commercially: its [terms](https://composio.dev/terms) allow "commercial
purposes", and the next sentence excludes "any resale or commercial use of the platform". It also stores requests
and responses for up to a year unless Zero Data Retention is on.

Google Contacts is not built. Google has a server for it.

## Still open

- **Commercial use.** We found restrictions for Square, Intuit, Calendly, Canva and Google, listed
  above. For the others we found no ban, but have not confirmed permission in their terms.
- **Private data and models.** Several vendors restrict sharing or training on their data. A model
  whose host may keep prompts can never see data from a connected app.

## What NiloBot does itself

| Ability | Today | Missing | Phase |
| --- | --- | --- | --- |
| Business memory | Saves facts | Replacing and removing facts | 3 |
| SEO audit | Rule-based check of the company's own site | Enough for now | Later |
| Web browsing | Reads the company's own site only | Other sites, without letting a hostile page send private data out | 3 |
| Web search | None | A search provider, paid from the company's budget | 3 |
| Competitor research | None | Follows from search and browsing | 3 |
| Scheduled tasks | `packages/runtime` has schedules | A tool so the agent can use them | 3 |
| Finding opportunities | None | The review that runs by itself | 3 |
| Documents | None | Creating a file, then saving it to a connected app | 4 |
| Automating workflows | None | Policy gate and approvals first | 4 |
