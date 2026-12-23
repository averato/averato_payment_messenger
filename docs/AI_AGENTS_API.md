# AI agents in the Averato Messenger: the API a provider implements

**Version 1, 29 November 2026.**

A person can add an AI agent to their chats, as they add a contact. The agent lives on its provider's site (a web interface with a prompt). In the messenger, the person writes to it as to anyone. Each message goes to the agent's prompt; the agent's answers come back as messages.

- **Text only.** No voice, video, files or calls.
- **From the person's phone straight to the provider.** Nothing goes through Averato's servers, and Averato keeps nothing.
- **The provider reads the messages.** They are the agent's input. The messenger says so in the chat.

## 1. What the person enters in the messenger

| Field | Example | Meaning |
|---|---|---|
| Service address | `https://agents.example.com` | The provider's base URL (https). |
| Agent name | `ivan-research` | The agent's name on the provider's site. The person chose or got it there and must know it. |
| Access key | `ak_3f9…` (optional) | A key the provider gives the person for this agent. It is sent as `Authorization: Bearer <key>`. |
| Name in the chat | `Research helper` | What the person calls it in the messenger (by default, the agent name). |

## 2. The three endpoints

All are under `{base}/averato-agent/v1/agents/{agent}`, where `{agent}` is the agent name (URL-encoded). Requests and answers are JSON (UTF-8).

### 2.1 `GET {base}/averato-agent/v1/agents/{agent}`: the agent

Asked when the person adds the agent, to check the address, name and key.

```json
200 { "name": "ivan-research", "title": "Research helper", "description": "Finds and summarises sources.", "provider": "Example AI" }
```

`title`, `description` and `provider` are optional. Answer `401` for a wrong or missing key, and `404` for an unknown agent.

### 2.2 `POST {base}/averato-agent/v1/agents/{agent}/messages`: a message for the prompt

```json
{
  "conversation": "6f1c0e8a-…",
  "message": { "id": "b2d4…", "text": "Find me three studies on…", "at": "2026-11-29T10:15:00Z" },
  "from": { "name": "Ivan" }
}
```

- `conversation`: one id per chat between this person (this phone and their other devices) and this agent. Keep the context per conversation.
- `message.id`: unique. If the same id comes again (the phone retried), do not process it twice.
- `message.text`: up to 8000 characters, plain text.
- `from.name`: the person's display name in the messenger (for the agent's greeting, if wanted).

**Answer:**

```json
200 { "replies": [ { "id": "r-001", "text": "Here is what I found…", "at": "2026-11-29T10:15:04Z" } ], "cursor": "r-001" }
```

- `replies`: the answers ready now (zero or more), in order.
  - `id`: unique within the conversation.
  - `text`: up to 32000 characters, plain text with line breaks. Markdown is shown as plain text.
- `cursor`: optional, an opaque string. It marks where the next poll (2.3) continues.
- A long task: answer at once with `200 { "replies": [] }` or `202`, and give the answer through 2.3 when it is ready.

### 2.3 `GET {base}/averato-agent/v1/agents/{agent}/messages?conversation={id}&cursor={cursor}`: replies since the cursor

The phone asks while the person has the app open:
- every few seconds while the chat is open;
- about once a minute otherwise.

```json
200 { "replies": [ { "id": "r-002", "text": "…and a fourth one.", "at": "2026-11-29T10:16:30Z" } ], "cursor": "r-002" }
```

- Without `cursor`: every reply in the conversation, oldest first. Up to 100; send the rest on the next poll.
- With `cursor`: only the replies after it.
- The phone ignores a reply id it already has.

## 3. Rules

- **HTTPS only.** `http://localhost` is allowed for development.
- **CORS:** the requests come from the browser at `https://averato.com`. Answer `OPTIONS` and every request with:

  ```
  Access-Control-Allow-Origin: https://averato.com
  Access-Control-Allow-Methods: GET, POST, OPTIONS
  Access-Control-Allow-Headers: Authorization, Content-Type
  ```

  For the test city, also allow `https://test-city.averato.com`. Send the request's own origin back, if it is one of these.
- **Errors:** `401` (key), `404` (agent), `413` (text too long), `429` (too many; the phone waits and retries), `5xx` (the phone retries later). An error body may be `{ "error": "short_code", "message": "words for the person" }`.
- **Speed:** answer 2.2 within 30 seconds. For anything longer, use 2.3.

## 4. A complete example

`scripts/agent-example.mjs` (Node.js, no dependencies) implements all of this with an "agent" that echoes the message and adds a second reply a few seconds later, through 2.3:

```
AGENT_KEY=secret node scripts/agent-example.mjs        # http://127.0.0.1:8199, agent "echo"
```

In the messenger: **Add an AI agent**, with address `http://127.0.0.1:8199`, agent `echo` and key `secret`.

To connect a real agent: in 2.2, pass `message.text` to the agent's prompt for `conversation`, and put its answer in `replies` (or deliver it through 2.3).
