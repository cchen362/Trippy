export const TOKEN_PLACEHOLDER = 'YOUR_TOKEN';

// Plan 45 §2, rule 7 (D-45-9): the setup screen is a list of clients. One that signs in instead of pasting a token is one more entry here.
export const CLIENTS = [
  {
    id: 'claude-app',
    name: 'Claude app',
    steps: ({ address, token }) => [
      {
        text: 'Use your own Claude account for this. On a Team or Enterprise plan, everyone in it would share your token. On a computer, sign in to Claude in your browser and open this page.',
        code: 'https://claude.ai/customize/connectors',
        copyLabel: 'Copy link',
      },
      {
        text: 'Choose Add, then Add custom connector. Paste this address and choose Continue.',
        code: address,
        copyLabel: 'Copy address',
      },
      {
        // Claude puts "Bearer" in front itself here, so the token goes in alone.
        text: 'Name it Trippy. Under Sign-in method choose API key and paste this token. Under Send as choose Authorization: Bearer, then choose Add.',
        code: token,
        copyLabel: 'Copy token',
      },
      {
        text: 'Only if Claude shows Request headers instead: choose authorization, paste this as its value, then choose Add.',
        code: `Bearer ${token}`,
        copyLabel: 'Copy header value',
      },
      { text: 'Start a new chat and ask it to list your trips. Trippy is then in your other Claude apps too.' },
      { text: 'Only when you replace an older token: remove Trippy from that page first, then start again from the second step.' },
    ],
  },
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
