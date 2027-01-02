# Deploying to Cloud Run

Once the steps below are done, every push to `main` that passes CI is
deployed to Google Cloud Run, and the CI run checks the new version with
`/api/health`. Until then the **Deploy to Cloud Run** job is skipped.

You do these steps once, in your own Google and Neon accounts. Most of
them are commands to paste into **Cloud Shell** (the `>_` button at the
top of the [Google Cloud console](https://console.cloud.google.com)),
which already has `gcloud` installed and signed in.

The names below (`meal-planner`, `meal-planner-deploy`, `github`, ...)
are the ones the workflow in `.github/workflows/ci.yml` expects. Keep
them.

## The short way (works from a phone)

`scripts/setup-gcp.sh` does steps 1 and 4–7 below in one go and asks
only for a project id, the Neon connection string and the login
password. Running it again skips whatever already exists.

1. **Neon** (step 3): create the database and copy its connection
   string. The script changes its start to `postgresql+psycopg://`.
2. **Billing**: in the [console](https://console.cloud.google.com/billing),
   make sure you have a billing account (a payment card). If you have
   exactly one, the script links it to the new project.
3. **Cloud Shell**: open <https://shell.cloud.google.com/?show=terminal>
   (on a phone, turn on "Desktop site" in the browser menu) and paste:

   ```
   curl -fsSLO https://raw.githubusercontent.com/alexandersb98/food-opti-planner/main/scripts/setup-gcp.sh && bash setup-gcp.sh
   ```

   Answer its questions. Pasted values and the password are not shown.
   At the end it prints two values.
4. **Budget alert** (step 2), in the console.
5. **GitHub variables** (step 8): add the two printed values.
6. **First deploy** (step 9): **Run workflow**.

The sections below are what the script does, for reference or for doing
it by hand.

## What it costs

Nothing, as long as use stays within the free tiers:

| Service | Free each month | This app |
|---|---|---|
| Cloud Run | 180 000 vCPU-seconds, 2 million requests | a 30 s plan uses 30 vCPU-seconds |
| Artifact Registry | 0.5 GB storage | 2 images of about 125 MB |
| Secret Manager | 6 secret versions | 3, or 5 with the AI key (step 5b) and Jev's key (step 5d) |
| Neon (free plan) | 0.5 GB storage, 100 compute hours | one small database |

Google needs a payment card on file even for the free tiers. The budget
alert in step 2 emails you if anything starts costing money. It only
warns; it does not stop anything.

After an idle period the first request takes a few seconds, while Cloud
Run starts the container and Neon wakes the database.

## 1. Google Cloud project

Pick a project id. It must be unique across all of Google Cloud, for
example `meal-planner-` and a few letters of your own. In Cloud Shell:

```
PROJECT_ID=meal-planner-xyz     # your choice
REGION=europe-north1
gcloud projects create "$PROJECT_ID"
gcloud config set project "$PROJECT_ID"
```

Link a billing account (this is where the payment card is). In the
console: **Billing** → **Link a billing account**, or:

```
gcloud billing accounts list
gcloud billing projects link "$PROJECT_ID" --billing-account=XXXXXX-XXXXXX-XXXXXX
```

Turn on the services the app and the deploy use:

```
gcloud services enable run.googleapis.com artifactregistry.googleapis.com \
  secretmanager.googleapis.com iam.googleapis.com iamcredentials.googleapis.com \
  sts.googleapis.com
```

Cloud Shell forgets `PROJECT_ID` and `REGION` when it restarts. Set
them again if a later step complains they are empty.

## 2. Budget alert

In the console: **Billing** → **Budgets & alerts** → **Create budget**.

- Name: `Meal planner`
- Projects: only your new project
- Amount: 1 USD, or about the same in your billing account's currency
  (for example 10 SEK)
- Alert thresholds: 50 % and 100 % of actual spend
- Email alerts to billing admins and users: on

## 3. Neon database

1. Sign up at [neon.tech](https://neon.tech) (the free plan).
2. Create a project named `meal-planner` in an EU region, for example
   **AWS Europe Central 1 (Frankfurt)**.
3. On the project dashboard, press **Connect**. Turn **Connection
   pooling** off and copy the connection string. It looks like
   `postgresql://neondb_owner:...@ep-....eu-central-1.aws.neon.tech/neondb?sslmode=require&channel_binding=require`.
4. Change the beginning from `postgresql://` to
   `postgresql+psycopg://`. The app needs this prefix to use the
   database driver it has installed. Keep the rest, including
   `?sslmode=require...`.

The app creates its tables itself when it starts. Neon's free plan can
restore the database to any point in the last 6 hours, which is the
only backup for now.

## 4. Image repository

```
gcloud artifacts repositories create meal-planner \
  --repository-format=docker --location="$REGION"

cat > cleanup.json <<'EOF'
[
  {"name": "keep-newest", "action": {"type": "Keep"},
   "mostRecentVersions": {"keepCount": 2}},
  {"name": "delete-older", "action": {"type": "Delete"},
   "condition": {"tagState": "any"}}
]
EOF
gcloud artifacts repositories set-cleanup-policies meal-planner \
  --location="$REGION" --policy=cleanup.json --no-dry-run
```

The policy keeps the 2 newest images and deletes the rest, to stay
under the free 0.5 GB. Google applies it about once a day.

## 5. Secrets

The app reads three secrets: the database URL, the key that signs the
session cookie, and the hash of the login password.

Database URL (from step 3, with `postgresql+psycopg://`). `read -rs`
keeps it out of the shell history and off the screen:

```
read -rsp 'Database URL: ' VALUE; echo
printf '%s' "$VALUE" | gcloud secrets create database-url --data-file=-
```

Session key, a random one:

```
python3 -c 'import secrets; print(secrets.token_urlsafe(32), end="")' \
  | gcloud secrets create session-key --data-file=-
```

Password hash. Make it on your own computer, in the repository, as in
the README (`python3 -m server.hash_password` asks for the password
twice and prints the hash). Copy the printed line, then in Cloud Shell:

```
read -rsp 'Password hash: ' VALUE; echo
printf '%s' "$VALUE" | gcloud secrets create password-hash --data-file=-
```

## 5b. AI key (for recipe import and Find products)

Importing a recipe from a link or pasted text asks an AI service, and so does **Find
products** (step 5c). This step is optional: without it the app works as before,
and **Import recipe** on the Recipes page is disabled ("Needs an AI key").

Make an API key at the provider (Anthropic by default) and store it. In a new Cloud
Shell, first run `gcloud config set project` with your project id:

```
read -rsp 'AI API key: ' VALUE; echo
printf '%s' "$VALUE" | gcloud secrets create ai-api-key --data-file=-
```

The app also has to be allowed to read it. If you are doing the steps in order,
add `ai-api-key` to the list in step 6. If you come back to this later, or used
`scripts/setup-gcp.sh`, the app's account exists already, and this is the whole
command (with your own project id):

```
PROJECT_ID=meal-planner-xyz     # yours
gcloud secrets add-iam-policy-binding ai-api-key --project="$PROJECT_ID" \
  --member="serviceAccount:meal-planner-run@$PROJECT_ID.iam.gserviceaccount.com" \
  --role=roles/secretmanager.secretAccessor
```

Then set the repository variable `AI_ENABLED` to `true` (step 8), so that the
deploy passes the secret to the app.

The settings, all optional:

| Variable | Meaning | Default |
|---|---|---|
| `AI_PROVIDER` | `anthropic`, `gemini`, `openai` or `mistral`; the key must be that provider's | `anthropic` |
| `AI_MODEL` | the model id to ask (provisional, see the import spec's "Model comparison") | `claude-sonnet-5-5` |
| `AI_DAILY_LIMIT` | model calls a day (UTC); 0 refuses every call | 50 |

Set them as repository variables with the same names (step 8); the
deploy updates the ones that are set and removes the others from the
service. Of the other environment variables it touches only those in steps 5c and 5d
(one you set by hand in the console stays). The deploy refuses `AI_PROVIDER=fake`, a provider
for tests that also needs `AI_ALLOW_FAKE=true` to start. To see that it works, open
Recipes, press **+**: **Import recipe** is enabled, and
`/api/health` says `"ai_configured": true`.

Importing from a link needs outbound internet from the service. Cloud
Run's default has it; with a VPC connector set to route all egress, the
recipe sites must stay reachable. It needs no new secret or setting. The
fetch refuses the metadata server and private networks on every redirect,
so it can't be used to reach Google's internal services.

To rotate the key, add a new version of the secret and **Run workflow**:

```
read -rsp 'AI API key: ' VALUE; echo
printf '%s' "$VALUE" | gcloud secrets versions add ai-api-key --data-file=-
```

## 5c. Products from Mathem (optional)

With this the app finds products at Mathem for your ingredients, and uses their
prices and nutrition. Without it the app works as before.

It takes one setting, `MATHEM_CONTACT`: an email address. **It is sent to Mathem with
every request,** as their site asks bots to say who they are. Use one you don't mind
giving them. It has to be plain text without accents or line breaks, or the new version
doesn't start (the old one keeps running).

On GitHub, in the repository: **Settings** → **Secrets and variables** → **Actions** →
**Secrets** → **New repository secret**, name `MATHEM_CONTACT`. A repository variable
with that name (step 8) works as well, but is printed in the log of every deploy,
which anyone can read if the repository is public. Then **Run workflow** (step 9). To
see that it works, open `/api/health`: it says `"store_configured": true`.

After the first start with it there is an attribute **Cost** (kr), filled by Mathem's
prices. To use the nutrition too, open Settings in the app, then **Mathem** under
Data sources, and choose which attribute each column (protein, fat, fibre and so on)
fills.

**What is fetched, and how often.** One page at a time, at most one a second: a search
for each ingredient when you press **Find products** or add an ingredient, the page of a
product you accept, and, when you open the app, the pages of accepted products last
read over 7 days ago. **Refresh prices** reads all accepted ones. Nothing is
fetched while nobody uses the app.

**AI calls.** Find products needs the AI key (step 5b). It uses two calls for every 10
ingredients, and recipe import takes from the same daily limit, which is 50 unless you
set `AI_DAILY_LIMIT`. So 300 ingredients need about 60 calls. Either press **Find
products** again the next day (what it found is kept), or set `AI_DAILY_LIMIT` to
100 for the first time and remove it afterwards, each time with **Run workflow**. The
day changes at midnight UTC. Your provider charges for the calls.

Afterwards it takes little: two calls when you add an ingredient, one for **Search
again**, and two for every 10 ingredients whose product is no longer sold, to find a
replacement. That search also follows the refresh on opening the app, for at most 20
ingredients at a time, so about 4 calls.

**To turn it off,** delete the secret (and the variable, if you made one) and **Run
workflow**. Accepted products keep the prices and nutrition they last had, and
nothing more is fetched.

**If the app says "Mathem's site may have changed",** see
[the README](../README.md#mathem-changed) for what to do.

The deploy refuses a repository variable `STORE_FAKE`, which puts invented products in
place of Mathem's for tests, and removes it from the service if it is there.

**If you change the deploy command:** a round of Find products or Refresh prices can take
minutes, and the server ends it by itself in time for Cloud Run's limit,
`--timeout=360` (seconds) in `.github/workflows/ci.yml`. The slowest one takes up to
340 seconds. The times are set in the code (the sum is explained at `WAIT` in
`server/store_run.py`), so a lower `--timeout` needs a change there too, or rounds are
cut off in the middle.
`--max-instances=1` matters as well: only one search or refresh runs at a time, and
each instance keeps track of its own only.

## 5d. Labels with Jev (optional)

With this, Jev, a model by TypeSafe, answers your own questions ("labels") about every
food in the data sources, to filter and sort them by. Without it the app works as
before: labels can be made and edited, but **Try** and **Run** are off.

Make an API key at TypeSafe and store it. Jev's key is its own, apart from the AI key
in step 5b. `read -rs` keeps it off the screen and out of the shell history. In a new
Cloud Shell, first run `gcloud config set project` with your project id:

```
read -rsp 'TypeSafe API key: ' VALUE; echo
printf '%s' "$VALUE" | gcloud secrets create jev-api-key --data-file=-
unset VALUE
```

Never put the key in a file in the repository or in a GitHub variable.

The app also has to be allowed to read it. If you are doing the steps in order, add
`jev-api-key` to the list in step 6. If you come back to this later, or used
`scripts/setup-gcp.sh`, the app's account exists already, and this is the whole
command (with your own project id):

```
PROJECT_ID=meal-planner-xyz     # yours
gcloud secrets add-iam-policy-binding jev-api-key --project="$PROJECT_ID" \
  --member="serviceAccount:meal-planner-run@$PROJECT_ID.iam.gserviceaccount.com" \
  --role=roles/secretmanager.secretAccessor
```

Do both before the next step: a deploy that asks for a secret that isn't there, or that
the app may not read, fails (the old version keeps running).

Then set the repository variable `JEV_ENABLED` to `true` (step 8), so that the deploy
passes the secret to the app, and **Run workflow** (step 9). To see that it works, open
`/api/health`: it says `"jev_configured": true`. That only says that there is a key. To
see that TypeSafe accepts it, open Settings, **Your labels**, make a label and press
**Try on 20 foods**.

The settings, both optional, are repository variables with the same names. The deploy
updates the ones that are set and removes the others from the service:

| Variable | Meaning | Default |
|---|---|---|
| `JEV_MODEL` | the model to ask | `jev-latest` |
| `JEV_DAILY_LIMIT` | requests to Jev a day (UTC), trials included; 0 refuses every one | 20000 |

**What is sent.** For each food its name, its food groups and the label's text, to
`api.typesafe.ai`. Nothing about you.

**What it costs.** One request for each food, so 2,606 for a label on the whole
Livsmedelsverket list: 3 to 5 US cents at the size measured in
[the trial](../scripts/jev_trial/report.md), and about $0.30 for a day that uses up the
limit with labels of that size. The limit counts requests, not their length, so a label
with many options or long descriptions costs more. The price per token is one listed by
third parties, so check it with TypeSafe, who charge for the requests.

**To rotate the key,** or if you stored the wrong one, add a new version of the secret
and **Run workflow**:

```
read -rsp 'TypeSafe API key: ' VALUE; echo
printf '%s' "$VALUE" | gcloud secrets versions add jev-api-key --data-file=-
unset VALUE
```

**To turn it off,** delete the variable `JEV_ENABLED` and **Run workflow**. The labels
and the answers they have stay, and still filter, sort and give tags.

The deploy refuses a repository variable `JEV_FAKE`, which puts invented answers in
place of Jev's for tests, and removes it from the service if it is there.

## 6. Service accounts

Two accounts: `meal-planner-run` is what the app runs as and can only
read the app's secrets (three, or up to five with the optional keys); `meal-planner-deploy` is what GitHub signs in
as and can push images and deploy.

```
gcloud iam service-accounts create meal-planner-run --display-name="Meal planner app"
gcloud iam service-accounts create meal-planner-deploy --display-name="Meal planner deploys from GitHub"
RUN_SA="meal-planner-run@$PROJECT_ID.iam.gserviceaccount.com"
DEPLOY_SA="meal-planner-deploy@$PROJECT_ID.iam.gserviceaccount.com"

for secret in database-url session-key password-hash; do  # add ai-api-key and jev-api-key if you made them (steps 5b and 5d)
  gcloud secrets add-iam-policy-binding "$secret" \
    --member="serviceAccount:$RUN_SA" --role=roles/secretmanager.secretAccessor
done

gcloud artifacts repositories add-iam-policy-binding meal-planner --location="$REGION" \
  --member="serviceAccount:$DEPLOY_SA" --role=roles/artifactregistry.writer
gcloud projects add-iam-policy-binding "$PROJECT_ID" \
  --member="serviceAccount:$DEPLOY_SA" --role=roles/run.admin
gcloud iam service-accounts add-iam-policy-binding "$RUN_SA" \
  --member="serviceAccount:$DEPLOY_SA" --role=roles/iam.serviceAccountUser
```

`roles/run.admin` is needed because each deploy makes the service
public (anyone can reach the login page). The app's own password
protects everything else.

## 7. Let GitHub sign in (Workload Identity Federation)

GitHub gets a short-lived token for each run instead of a stored key.
Only runs on `main` of this repository are accepted, so a pull request
or another branch cannot deploy.

```
gcloud iam workload-identity-pools create github \
  --location=global --display-name="GitHub Actions"

gcloud iam workload-identity-pools providers create-oidc github \
  --location=global --workload-identity-pool=github --display-name="GitHub" \
  --issuer-uri="https://token.actions.githubusercontent.com" \
  --attribute-mapping="google.subject=assertion.sub,attribute.repository=assertion.repository,attribute.ref=assertion.ref" \
  --attribute-condition="assertion.repository == 'alexandersb98/food-opti-planner' && assertion.ref == 'refs/heads/main'"

PROJECT_NUMBER="$(gcloud projects describe "$PROJECT_ID" --format='value(projectNumber)')"
gcloud iam service-accounts add-iam-policy-binding "$DEPLOY_SA" \
  --role=roles/iam.workloadIdentityUser \
  --member="principalSet://iam.googleapis.com/projects/$PROJECT_NUMBER/locations/global/workloadIdentityPools/github/attribute.repository/alexandersb98/food-opti-planner"

echo "GCP_PROJECT_ID=$PROJECT_ID  GCP_PROJECT_NUMBER=$PROJECT_NUMBER"
```

If the repository is renamed or moved, change the repository name in
the last two commands (`gcloud iam workload-identity-pools providers
update-oidc` with the same flags, and a new binding).

## 8. GitHub repository variables

On GitHub, in the repository: **Settings** → **Secrets and variables**
→ **Actions** → **Variables** → **New repository variable**. Add the
two values the last command printed:

| Name | Value |
|---|---|
| `GCP_PROJECT_ID` | the project id |
| `GCP_PROJECT_NUMBER` | the project number |

These are not secrets. The app's passwords and keys are never stored in GitHub.

For recipe import (step 5b) also add `AI_ENABLED` = `true`, and
`AI_PROVIDER`, `AI_MODEL` or `AI_DAILY_LIMIT` if you want other values
than the defaults. For products from Mathem, see step 5c, and for labels step 5d.

## 9. First deploy

On GitHub: **Actions** → **CI** → **Run workflow** (branch `main`). The
run tests everything, then deploys. When it is green, open the
**Deploy to Cloud Run** job: its summary shows the app's address
(`https://meal-planner-....europe-north1.run.app`). Open it and log in
with your password.

If the deploy fails:

- **Authentication errors** in the first step: check the two variables
  and steps 6–7.
- **The deploy step fails** and the log mentions the container did not
  start: open **Cloud Run** → `meal-planner` → **Logs** in the console.
  A wrong database URL or password hash shows there.
- **The health check fails**: the app started but cannot reach the
  database. Check the database URL secret, and that the Neon project
  is not paused or deleted.

## Data source files

The app reads ingredient data sources from `server/data_sources/*.json.gz`
(or the folder in `DATA_SOURCES_DIR`) when it starts. The image copies
`server/`, so a file committed there is deployed with the app. The
Livsmedelsverket file, `server/data_sources/livsmedelsverket.json.gz`, is in
the repository. To refresh it, run `python3 scripts/import_livsmedelsverket.py`
(it needs network access to `dataportal.livsmedelsverket.se`; the README's
"Refreshing the Livsmedelsverket data file" has the steps) and commit the new
file; the app loads it on its next start because the version changed. Back up
the database before the first deploy with the file, as loading it writes about
2,600 foods. Without a file the app works as before, with no data source to add
ingredients from.

## Later changes

To change a secret, add a new version of it, then **Run workflow**
again so a new version of the app reads it. For example, a new
password (hash made as in step 5):

```
read -rsp 'Password hash: ' VALUE; echo
printf '%s' "$VALUE" | gcloud secrets versions add password-hash --data-file=-
```

The same works for `session-key` (logs out every session) and
`database-url`. The free tier counts 6 active secret versions. With the
AI key (step 5b) and Jev's key (step 5d) 5 are in use, so a second change goes past it:
disable the old version each time with
`gcloud secrets versions disable VERSION --secret=NAME`.

To stop deploying, delete the `GCP_PROJECT_ID` repository variable; the
deploy job is skipped again. To take the app offline:
`gcloud run services delete meal-planner --region=europe-north1`.
