# Categories with n8n and Baserow

Optional. Semantic Album sends each AI description to an n8n workflow. The workflow tidies the text, sorts the photo into categories by the rules in a Baserow table, keeps a text record in a second table, and returns the result. Photos are never sent.

| Baserow table | Columns |
| --- | --- |
| **Category rules** | `Category`, and `Words`: a comma-separated list. A rule applies when one of its words (or the plural) is in the description or tags |
| **Photos** | `Description`, `Tags`, `Categories` (linked to the rules), `Photo ID` |

To change how photos are sorted, edit **Category rules** in Baserow, then press **Apply rules to all photos** on the app's Settings page.

## Setting it up

1. Register at [baserow.io](https://baserow.io); the free plan is enough (3,000 rows). To use your own Baserow server, set `BASEROW_URL` in `Album/.env`.
2. Start n8n in this folder:

   ```bash
   cp .env.example .env      # then set N8N_ENCRYPTION_KEY
   docker compose up -d
   ```

   Open <http://localhost:5678>, create the owner account, then create an API key under **Settings → n8n API** and put it in `Album/.env` as `N8N_API_KEY`.
3. Start the app (`pnpm start` in `Album/`), and in another terminal run:

   ```bash
   node n8n/setup.mjs
   ```

   It asks for your Baserow e-mail and password once, creates the tables and an access token, deploys the workflow, tests it with one record that it deletes again, and connects the app. Run it again after changing the workflow.

`node n8n/setup.mjs --share` also makes read-only public links to both tables. Anyone with a link can read every description in them, so use it with a demo library only.

## Files

- `workflow.mjs`, `code/`: the workflow and the scripts of its two Code steps.
- `rules.json`: the rules a new table starts with.
- `setup.mjs`: sets up both services.
- `album-text.workflow.json`: the workflow as last deployed, for review or for importing by hand.
- `compose.yaml`, `.env.example`: n8n in Docker.
