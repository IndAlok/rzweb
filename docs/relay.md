# Relay

An AI client can [work on a file in a browser tab](../mcp/README.md#a-file-in-a-browser-tab) on the same computer without anything else. If browser and client run on two computers, both connect to a relay. [relay/](../relay) is a small Cloudflare worker that you can deploy.

The relay cannot read the messages. Both ends encrypt them with a key from the link, and browsers never send that part of a link. A third connection to the same pair is refused. The relay sees two random names, the connecting addresses, sizes and times, and keeps no message.

## Run one

1. Put the address of your page into `PAGES` in `relay/wrangler.toml`. The relay refuses other pages.
2. Run `npx wrangler deploy` in `relay/`.
3. Put the address it prints into `relay` in `online.json`, with `wss://` in front, and build the page again. If your site has a [content policy](guide.md#content-policy), add the address to `connect-src`.
4. Start the MCP server with `--tab https://your-page/ --relay wss://<that address>`.

| Limit | Value |
| --- | --- |
| One message | 1 MiB. The ends split longer ones |
| Each side in a minute | 2,000 messages and 256 MiB |
| Time without a message | 70 minutes |
