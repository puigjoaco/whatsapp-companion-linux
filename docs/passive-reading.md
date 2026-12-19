# Can Companion read other chats without opening them?

Keep the existing workflow. The isolated connector can supply a fragment of the
conversation already on screen. The sources and permissions in this build do
not support a read-only inbox, even when the caller accepts partial results.
This investigation adds no command, storage, permission or linked device.

## What the available data can tell us

| Question | Evidence | Safe interpretation |
| --- | --- | --- |
| Which chats are loaded? | [Startup detection](../src/connector/boot.ts) can report a ready list for an empty pane. [The connector](../src/connector/dom.ts) tracks the selected row and reads messages under `#main`. | No inventory of other chats. A missing pane or row leaves coverage unknown. |
| How many unread messages are in a chat? | [The tray](../src/main/tray-badge.ts) parses a number from the window title. It returns zero for missing or invalid titles too. Changing another row's badge leaves the conversation snapshot unchanged. | Per-chat count and manual unread status are unknown. Report zero only with explicit evidence for that chat. |
| Can a caller page through messages? | [The snapshot schema](../src/shared/model.ts) caps the window at 30 messages. A new row can shift the entire window while `revision` stays the same. | An offset against a refreshed window can duplicate or skip rows. The end of one window says nothing about older history. |
| What does a search miss? | The connector keeps up to 4,000 UTF-16 code units of message text. A fixture with 31 mounted rows has a match in the first row and another beyond the text limit in the last row. Neither survives in the snapshot. | Literal search is possible within the returned text only. Report the scope and missing coverage, even with zero matches. |

[Conversation recognition](../src/main/conversations.ts) can store hashes of
overlapping message IDs for local preferences. It can also write during
identification. It provides neither a message archive nor proof of the signed-in
account. Two rows can share a name, and opaque message IDs can leave `chatId`
unknown. A snapshot also includes the draft. Passing it through wholesale would
disclose unrelated data.

## Access decision

- The [isolated preload](../src/preload/remote.ts) has no page-callable API.
  The [project rules](../AGENTS.md) limit main-world execution to the existing
  opt-in sticker action and notification click wrapper. Neither authorizes
  querying WhatsApp's private collections or reading notification contents.
- The [main-process guard](../src/main/background-access.ts) supports takeover
  and the [launcher](../linux/session/launcher.mjs) enforces exclusive access.
  The [debug transport](../linux/session/debug.mjs) forwards general browser
  commands. Its window protections cannot restrict a caller to a particular
  account, chat and read operation. The guard pipe carries decisions, not chat data.
- A compatible source would need independent account and chat identity,
  explicit partial results and a read grant enforced by main. Invalidate a
  cursor on a changed result set, session, owner or user intervention. Discard
  late results. Do not open a chat, scroll to fetch more, mark read or fall
  back to broader access to fill a gap.

## Reproduce offline

From the repository root with dependencies installed, run

```sh
./node_modules/.bin/vitest run tests/dom.test.ts tests/conversations.test.ts \
  tests/tray-badge.test.ts tests/startup-boot.test.ts tests/background-access.test.ts
```

The [DOM tests](../tests/dom.test.ts) exercise the real connector on synthetic
markup. They establish limits of its output. They cannot establish WhatsApp's
network activity, read receipts or effects on another device. No live account
was used. Equivalence to the existing workflow remains unproven.
