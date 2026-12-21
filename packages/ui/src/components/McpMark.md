---
category: Identity
---
# McpMark

The Model Context Protocol's mark, drawn in `currentColor`: the far end of a connection to a remote MCP server whose
own site has no icon (the page a server's sign-in returns to). Never altered beyond its colour.

```tsx
<ConnectSignal from={<ApxMark />} to={<McpMark size={28} />} state="connected" />
```
