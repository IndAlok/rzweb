# relay

an ai client can [work on a file in a browser tab](../mcp/README.md#a-file-in-a-browser-tab). on one computer it needs nothing else. between two computers, [relay/](../relay) passes the messages along. it is a small worker for cloudflare without packages.

no relay runs for this repository: `relay` in `online.json` is empty, and the page refuses links that need one.

## what it sees

both ends make their key from the secret behind the `#` of the link, which a browser never sends. they seal each message with aes-gcm. the relay sees two random names, the addresses that connect, sizes and times. it keeps no message and forgets the pair when one end leaves.

| limit | is |
| --- | --- |
| one message | 1 MiB, longer ones are sent in pieces |
| each side in a minute | 2,000 messages and 256 MiB |
| without a message | 70 minutes |

a third connection to a pair is refused.

## run one

1. put the address of your page in `PAGES` in `relay/wrangler.toml`. other pages are refused.
2. run `npx wrangler deploy` in `relay/`.
3. put the address that it prints in `relay` in `online.json`, with `wss://` in front, and build the page again. with a [content policy](../README.md#content-policy) add it to `connect-src`.
4. start the server of the ai client with `--tab https://your-page/ --relay wss://<that address>`.

`node --test test/relay.test.mjs` in `mcp/` runs the worker with stand-ins for its sockets.
