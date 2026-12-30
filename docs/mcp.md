# Connect an assistant to Trippy

Trippy can be read, and with your permission changed, by an assistant you already use: the Claude app, Claude Code, Codex, or any tool that speaks MCP (the Model Context Protocol). The assistant reads your screenshots and emails itself. Trippy checks what it sends and stores it, and makes no AI call of its own for any of this.

**Everything you need is on one screen: Account → Integrations.** It shows the server address, creates your token and gives each tool's setup steps with the address and token already filled in. This page says the same thing in one place, and what to expect afterwards.

## 1. Create a token

1. Open **Account → Integrations → New token**.
2. Name it after the tool and the computer, for example `claude-code-laptop`. One token per tool lets you cut one off without touching the others.
3. Choose what it may do (see [The three permissions](#the-three-permissions)) and when it expires.
4. Copy the token. Trippy shows it once and keeps only a fingerprint of it.

A token is a password to your trips. Both Claude Code and Codex keep it as plain text in a file in your home folder, so create one only for a computer you trust, and never put it in a shared folder or a repository. The Claude app keeps it with your Claude account, on Anthropic's servers.

## 2. Set up your tool

In the steps below, replace `YOUR_TOKEN` with your token and `YOUR_ADDRESS` with the address on the Integrations screen. For the hosted Trippy that is `https://trippy.zyroi.com/mcp`.

### The Claude app

Use your own Claude account. On a Team or Enterprise plan everyone in the organisation would share your token, and so your trips.

1. On a computer, sign in to Claude in your browser and open `https://claude.ai/customize/connectors`.
2. Choose **Add**, then **Add custom connector**. Paste `YOUR_ADDRESS` and choose **Continue**.
3. Name it `Trippy`. Under **Sign-in method** choose **API key** and paste `YOUR_TOKEN` on its own. Under **Send as** choose **Authorization: Bearer**, which puts the word `Bearer` in front for you. Then choose **Add**.
4. Only if Claude shows **Request headers** instead: choose `authorization`, enter `Bearer YOUR_TOKEN`, with the space, then choose **Add**.
5. Start a new chat to use it. Trippy is then in your other Claude apps too.

To swap in a new token, remove Trippy from that page first, then add it again: Claude cannot change the token of a connector it has saved.

If the token can change trips, look at the permission mode beside Claude's message box. In **Auto**, Claude can save without a permission prompt: when tried, it showed the change and asked in the chat first, but nothing forces it to. In a mode that does prompt, do not choose **Allow always** for applying a draft, the step that saves. For no risk at all, give the token **Read your trips** only.

### Claude Code

```
claude mcp add --transport http --scope user trippy YOUR_ADDRESS --header "Authorization: Bearer YOUR_TOKEN"
```

Run it in a terminal on your computer. `--scope user` makes Trippy available in every folder; without it, only in the folder where you ran the command. `claude mcp list` should then say `Connected` beside `trippy`. Start a new session to use it.

To swap in a new token, run `claude mcp remove --scope user trippy` first, then the line above again.

### Codex

Add this at the end of `config.toml` in the `.codex` folder of your home folder (`~/.codex/config.toml`, or `C:\Users\<you>\.codex\config.toml` on Windows). If the file already has an `[mcp_servers.trippy]` section, replace it: two sections with one name stop Codex from reading the file.

```toml
[mcp_servers.trippy]
url = "YOUR_ADDRESS"
http_headers = { "Authorization" = "Bearer YOUR_TOKEN" }
```

Start a new Codex session to use it. The command line and the editor extension read the same file.

To keep the token out of the file, use `bearer_token_env_var = "TRIPPY_MCP_TOKEN"` instead of the `http_headers` line, and set that variable wherever Codex starts.

Leave `default_tools_approval_mode` as it is. Setting it to `approve` lets Codex save changes to your trip without asking you.

### Any other tool

The tool needs a remote MCP server over **Streamable HTTP**, with two settings:

- the address: `YOUR_ADDRESS`
- a request header named `Authorization` with the value `Bearer YOUR_TOKEN`

To check a token without an assistant, the MCP Inspector lists what the server offers:

```
npx @modelcontextprotocol/inspector --cli YOUR_ADDRESS --transport http --header "Authorization: Bearer YOUR_TOKEN" --method tools/list
```

### The ChatGPT apps

These connect by signing in, which Trippy does not offer yet. There are no steps for them here.

## 3. Try it

Ask: *"List my Trippy trips."* Then something it can only know from Trippy: *"What have I saved for Porto that isn't in the plan?"*

## The three permissions

| Permission | What it allows |
|---|---|
| **Read your trips** (`trips:read`) | Your own trips and those shared with you: the plan, bookings with their references, saved places, costs, and what booking documents say |
| **Change your trips** (`trips:write`) | Create a trip, and add, change or remove bookings and stops. Every change starts as a preview and is saved only when that preview is applied |
| **Add documents** (`documents:write`) | Attach a screenshot or PDF to a booking that is already in Trippy |

- Changing a trip needs both of the first two: an assistant has to read a trip to know what it is changing.
- A new booking read from a screenshot or PDF can carry that file with **Change your trips** alone.
- A token reaches exactly the trips you can open. A trip someone stops sharing with you is gone from the assistant too.

## What an assistant can do

- **Read:** your trips, the plan day by day, bookings, saved places, costs with who owes what, and the conditions Trippy found in your booking documents (such as a cancellation deadline), each with the sentence it came from.
- **Look up places** Trippy already has for a city on the trip.
- **Bookings:** add several at once, change one in place (it keeps its documents, costs and stop), and delete.
- **The trip:** create one with or without a booking, rename it, and change its dates and destinations. If shorter dates drop a day that has stops, each stop must be moved or removed in the same change.
- **The plan:** add, change, move, remove and reorder stops.
- **Documents:** attach the original file to a booking: PNG, JPEG or WebP up to 5 MB, PDF up to 10 MB, four per booking. The tool has to be able to send a file from your computer.

## What it cannot do

- **Save without a preview.** Every change is previewed first and lasts 30 minutes. If the thing it covers changes in the meantime, the preview is refused and nothing is saved. Whether you are asked before a preview is applied is up to your tool: Trippy marks that step as one that changes data, and a tool set to approve everything will not stop there.
- **Add or settle a cost.** Costs are read here and changed in the app.
- **Save or unsave a place,** invite people, or change the share link.
- **See more than you can,** or reach another person's trips.
- **Start a Discovery search.** It sees only the places Trippy already holds.

## Tokens over time

- **Expiry.** From 14 days before, the token's row on the Integrations screen says when it ends. A token cannot be extended: create a new one and swap it in.
- **Revoke** stops a token at once. **Delete** then removes its row. Bookings and stops the assistant already saved stay where they are.
- **How to connect,** on each live token's row, shows the setup steps again, without the token.

## When it does not connect

| What the tool says | What it means |
|---|---|
| "The access token has expired" or "has been revoked" | Create a new token and swap it in |
| "The access token is missing or invalid" | The token was not copied whole, was deleted, or the word `Bearer` and the space after it are missing |
| "This token lacks the … scope" | The token was made without that permission. Permissions cannot be added later: create a new token |
| "Too many requests" | More than 120 requests in a minute from one token. Wait a minute |
| Trippy is not in the tool's list at all | Start a new session. Tools read their setup when they start |
