export const TOKEN_PLACEHOLDER = 'YOUR_TOKEN';

// Plan 45 §2, rule 7 (D-45-9): the setup screen is a list of clients. One that signs in instead of pasting a token is one more entry here.
export const CLIENTS = [
  {
    id: 'claude-code',
    name: 'Claude Code',
    steps: ({ address, token }) => [
      {
        text: 'On your computer, open a terminal and run this. If it says trippy already exists, do the last step first.',
        code: `claude mcp add --transport http --scope user trippy ${address} --header "Authorization: Bearer ${token}"`,
        copyLabel: 'Copy command',
      },
      {
        text: 'Check it. The line for trippy should say Connected.',
        code: 'claude mcp list',
        copyLabel: 'Copy command',
      },
      { text: 'Start a new Claude Code session and ask it to list your trips.' },
      {
        text: 'Only when you replace an older token: run this, then the first step again.',
        code: 'claude mcp remove --scope user trippy',
        copyLabel: 'Copy command',
      },
    ],
  },
  {
    id: 'codex',
    name: 'Codex',
    steps: ({ address, token }) => [
      { text: 'On your computer, open the file config.toml in the .codex folder of your home folder. Make the file if it is not there.' },
      {
        text: 'Paste this at the end and save. If the file already has a trippy section, replace that section instead.',
        code: [
          '[mcp_servers.trippy]',
          `url = "${address}"`,
          `http_headers = { "Authorization" = "Bearer ${token}" }`,
        ].join('\n'),
        copyLabel: 'Copy section',
      },
      { text: 'Start a new Codex session and ask it to list your trips. The command line and the editor extension both read this file.' },
    ],
  },
  {
    id: 'other',
    name: 'Any other tool',
    steps: ({ address, token }) => [
      {
        text: 'Choose a remote MCP server over HTTP, sometimes called Streamable HTTP, and give it this address.',
        code: address,
        copyLabel: 'Copy address',
      },
      {
        text: 'Add a request header named Authorization with this value.',
        code: `Bearer ${token}`,
        copyLabel: 'Copy header value',
      },
    ],
  },
];
