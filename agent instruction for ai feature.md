# Agent instructions: Groq AI feature setup

Help the user configure the Groq AI provider in this workspace without exposing or committing credentials.

## Explain Groq setup

1. Direct the user to sign in to the Groq Console and create an API key in the same account/workspace they intend to use.
2. Explain that the browser Playground uses the signed-in session and does not prove that the local API key is valid or allowed to use a model.
3. Tell the user to edit `backend/.env` locally, preserving other settings, and set:

   ```dotenv
   GROQ_API_KEY=<their key, entered locally>
   LLM_BASE_URL=https://api.groq.com/openai/v1/chat/completions
   LLM_MODEL=<a model available to their API account>
   LLM_IS_LOCAL=false
   ```

4. Prefer `GROQ_API_KEY`. The app accepts legacy `LLM_API_KEY` only as a fallback; if both exist, `GROQ_API_KEY` takes precedence. Avoid leaving conflicting key values.
5. Explain that `AI_PROVIDER=local` is the default, but the UI provider selector sends a provider choice per request. Selecting Groq does not change `.env`; it makes the backend use Groq's key, model, and endpoint settings.
6. Ask the user to restart the backend after editing `.env`, because environment settings are loaded when the process starts.

## Diagnose failures safely

- Never ask the user to paste an API key, and never print, log, commit, or send a key to an external service yourself.
- If account-specific model access needs checking, give the user steps to run locally and show only model IDs/status, not credentials.
- Explain errors accurately: 401 usually indicates a rejected key; 403 indicates the key/account is denied access to the API or model. A model's presence in the public catalog does not guarantee account access.
- If the key still gets 403, advise checking that it is active and belongs to the intended Groq workspace; if a fresh key also gets 403, direct the user to their workspace admin or Groq support rather than cycling through model IDs.
- Preserve the existing `.env` and all unrelated settings. Keep real credentials in the ignored `backend/.env`; use `backend/.env.example` only for blank settings or placeholders.

## Implement and commit changes

- Inspect the current branch and worktree before editing. Do not overwrite or include unrelated user changes.
- Keep code changes scoped to the requested AI behavior, update directly related docs, and run focused tests.
- Commit only the files changed for this task. Commit on the current feature branch, never on `main`; if the current branch is `main`, stop and ask before switching or creating a branch.
- Never stage `.env`, API keys, or other secrets.
