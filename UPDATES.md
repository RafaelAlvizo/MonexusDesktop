# Updating Monexus Desktop and its assistant API

## Prepare the change

- Check each changed desktop action against its workspace callable, MCP tool and any related webhook. Use the same permission, revision, optional-field and response semantics at each entry point. Keep earlier clients and stored records working.
- For meeting scheduling, exercise creation, edits, guest access and cancellation. Check a finite duration, explicit `null` for no time limit and an omitted duration on edit. Compare the returned meeting across create, get, list and update.
- Set the desktop and Functions package versions and both lockfiles to the release version. Write the user-facing changes in `RELEASE_NOTES.md`.

## Verify the contract

- In the full workspace with the Functions dependencies installed, run `npm run mcp:sync` to generate `public/mcp-manifest.json` from the server tool catalog. Run `npm run mcp:check` to compare the complete contract.
- Run `npm test`. With the Auth, Firestore, Realtime Database, Storage and Functions emulators running for `demo-monexus`, run `npm run test:mcp`. Exercise the affected desktop screens, then run `npm run installer`. The Windows build checks the bundled manifest version.
- For message webhooks, test an inbound DM, the owner’s own message, channel membership and a mention. Check the JSON body, signature, receiver authentication, outbound HTTP result and receipt. An Eventarc acknowledgement records delivery to the Cloud Function. The webhook receipt records delivery to the receiver.

## Roll out and verify

- Deploy the changed workspace, assistant MCP and event functions from the private backend workspace. Keep the deployed trigger, identity and configuration for each function. The public desktop distribution contains the generated manifest and the installer workflow.
- Compare the live MCP endpoint’s `/manifest` with the bundled JSON. Verify `initialize`, `tools/list` and an affected tool using a test account with the intended scopes. Publish the desktop release after its hosted dependencies are ready.
- If an assistant still shows an older schema, reconnect it to refresh its tool list. An existing valid token can be reused.

## Cursor automation setup

- Register the automation’s public webhook URL through `register_webhook`. In Monexus, open Settings → AI assistant → Cursor webhooks and save the key from the automation’s **Generate auth header** control. This key belongs to the receiving automation.
- New subscriptions use `X-Monexus-Signature: t=<seconds>,v1=<hex>`. The digest is HMAC-SHA256 with the Monexus signing secret over the Unix timestamp, a period and the exact JSON request bytes. Existing non-Cursor subscriptions keep their original signature format. Use `list_webhooks` to see the format.
- Inspect structured Cloud Logging entries on `mcpChatEvent` by hook ID and source event ID. Successful deliveries include the receiver’s status. Failures record the HTTP status when a response was received. The worker awaits the POST before writing a receipt and retries failures within its delivery window.
