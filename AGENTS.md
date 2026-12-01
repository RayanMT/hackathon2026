# AI agent setup instructions

## Environment configuration

- The backend reads its environment from `backend/.env`. Use `backend/.env.example` as the template.
- Never print, copy into source control, or overwrite the user's existing `backend/.env`. It is ignored by Git; do not read its secret values into logs or responses.
- Use `GROQ_API_KEY` for the GroqCloud key. `LLM_API_KEY` remains supported for existing setups.
- For GroqCloud, set `LLM_BASE_URL` to `https://api.groq.com/openai/v1/chat/completions`, set `LLM_MODEL` to a no-cost model available to the user's account, and set `LLM_IS_LOCAL=false`. Verify current model access and pricing; do not assume a model is free.
- Keep provider credentials in the backend only. Never expose them through frontend code or `VITE_*` variables.

## AI API contract

- `POST /api/ask` accepts `question`, `attacked`, `isolated`, `horizon`, `crews`, and optional `history` and `anonymize_labels`.
- The route loads the current graph, simulates the requested scenario when attack nodes are supplied, and passes both to `backend/llm_service.py`.
- Successful responses have `answer` and `source: "llm"`. Configuration and provider failures return explicit non-2xx errors; do not disguise them as generated answers.

## Updating and validating

- Before syncing project changes, inspect `git status` and preserve existing local edits. Fetch `origin/main`; fast-forward only when it will not discard work.
- Install backend dependencies from `backend/requirements.txt` and start the API from `backend/` with `uvicorn main:app --reload --port 8000`.
- Verify `/api/ask` using a mocked provider in tests or local checks; do not send the user's API key to external services as a test.
- Update this guide and the human setup instructions in `README.md` if AI configuration or the API contract changes.
