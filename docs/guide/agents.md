# Agents

An agent is a Markdown file. Its frontmatter says who it is, what it may do and what wakes it; the Markdown after it tells it what to do. An app links it next to its plugins:

```html
<link rel="plugin" href="../reading-list/library.js">
<link rel="agent" href="librarian.agent.md">
<link rel="plugin" href="/std/llm/anthropic.js">
```

The kernel turns the file into a plugin before it runs: a manifest made from the frontmatter, and the agent loop. So an agent is held to its manifest by the same gate as any plugin, a change it makes to data it doesn't own is reviewed by the person, and the plugins panel lists it like any other. The [librarian demo](../../demos/librarian/) is the whole example. It builds on [tools](tools.md), and is part of the [agent plugin](https://claude.ai/artifact/LaqdvStAKyAoEifqNpq2Ba) design.

## The file

```markdown
---
id: librarian
name: Librarian
description: Fills in a book's author and first year of publication when they're missing.
model: fast
permissions: [data:read:library, data:write:library]
on:
  - hook: data:changed:library
  - command: fill-missing
limits: { runs-per-hour: 30, tokens-per-day: 200000, steps: 8 }
---
You look after a reading list, kept in the `library` collection.

When a book is added or changed and it has a title but no author or no year,
fill in what's missing ...
```

| Field | What it is |
| --- | --- |
| `id`, `name` | Required, as in a plugin's manifest. |
| `description`, `version` | Optional, as in a plugin's manifest. Without a description, the instructions' first line is used. |
| `model` | Optional: a model's id, or a tier (`best`, `balanced`, `fast`). `default`, or none, uses the provider's setting. |
| `permissions` | What the agent may do, as in a plugin's manifest. Its tools are exactly what these let it call. |
| `on` | What wakes it: `- hook: <name>` for any hook it may listen to, `- check: <name>` for a hook it is [asked before the action happens](#checks-stopping-something-before-it-happens), `- command: <name>` for a command a plugin can start, `- message: true` for an inbox others can send to, and `- topic: <name>` for posts to a topic on the [bus](#messages-topics-and-the-board). A `hook` or `check` may add `when: '<pattern>'` on the next line: it wakes the agent only if the value, as JSON, matches. |
| `if-unsure` | Optional, for checks: `allow` (the default) or `block`, what happens to an action the agent couldn't check in time, within its limits, or with an answer. |
| `limits` | Optional: `runs-per-hour` (30), `tokens-per-day` (200000) and `steps`, the model turns in one run (12). |
| `acts-as` | Optional: `self` (the default), the agent acts under its own name; or `person`, it may [act for the person](#acting-for-the-person) once they let it. |
| `outside` | Optional: `true` for a file that lets [agents outside the app](outside-agents.md#or-with-an-agent-file) in, instead of an agent of the app's own. Such a file has only `id`, `name`, `description`, `version` and `permissions`. |
| `runner` | Optional: the [agent loop](#a-different-loop) to run, as an address relative to the file, such as `./plan-then-act.js`. Without one, the standard loop, [`/std/agents/runner.js`](../../std/agents/runner.js). |

The frontmatter is a small part of YAML: `key: value`, lists as `[a, b]` or `- item` lines, maps as `{ a: 1 }` or indented lines, and `#` comments. The file's name ends in `.agent.md`. An agent can't own a collection, so waking on `data:changed:<collection>` needs `data:read:<collection>` in `permissions`. `npm run check` reads the file the way the kernel does and says what is wrong.

The manifest the kernel makes adds to the permissions the file lists: `llm`, to ask the model; `agent`, to hear its commands; `hook:listen:<name>` for each hook in `on` (a `data:changed:<collection>` hook comes with `data:read:<collection>`); and `hook:intercept:<name>` for each check.

## A run

Each wake is one run, and runs go one at a time in the order they woke the agent:

1. The agent is told what woke it: the hook's name and value, or the command and its input.
2. It asks the model, with its instructions as the system prompt and its [tools](tools.md): every service method its manifest lets it call, such as `data_put_library`.
3. It calls the tools the model picks, through the gate, and gives the model their answers, until the model stops calling tools or the run reaches its step limit.

```mermaid
flowchart LR
    Wake["Something wakes it<br/>a hook, a command,<br/>a message or a topic"] --> Run["agent:wake<br/>a run begins"]
    Run --> Model["The model<br/>its instructions, and what woke it"]
    Model -->|calls a tool| Tool["The tool, through the gate"]
    Tool -->|agent:toolResult| Model
    Model -->|answers| Done["agent:done"]
    Tool -.->|step or budget limit| Done
```

A change the agent makes wakes other plugins as usual, but not the agent itself: the `data:changed` its own committed write causes is skipped. Anyone else's change to the same record still wakes it.

The loop reaches the model and its tools through the `agents` service, not `llm` and `tools` directly. So the kernel, not the agent, counts each run and token against its limits, and the kernel tells the app what happened.

## A different loop

The loop above is a file the site serves, [`std/agents/runner.js`](../../std/agents/runner.js), not part of the kernel. An agent can run another one, such as a loop that plans first and then acts, or one that reviews its own answer, by naming it in its frontmatter:

```yaml
runner: ./plan-then-act.js
```

The page fetches the loop next to the agent file, and the kernel puts it after the manifest it makes from the frontmatter and a constant, `AGENT`, holding what the file says (its instructions, what wakes it, its limits). So a loop is ordinary plugin code: its `export default async function (ctx)` runs in the agent's own worker, held to the agent's manifest, and it reaches the model and tools through the `agents` service, which counts its runs and tokens whatever the loop does. Copy the standard loop to start. If the loop doesn't load, the agent doesn't start, and the page says why: it never falls back to another loop.

## The agent:* events

Any plugin can listen to these with `hook:listen:agent:<name>`, or `hook:listen:agent:*` for all of them. The demo's [activity list](../../demos/librarian/activity.js) does. They say what an agent did, never the data it saw, the arguments it gave or what the model said, since a listener may not be allowed to read those. The model's last answer goes to the trace, for the person.

| Event | Value |
| --- | --- |
| `agent:wake` | `{ agent, run, trigger: { kind, name }, as? }`: a run began. `kind` is `hook`, `check`, `command`, `message` or `topic`; `as` is `"person"` when the agent [acts for the person](#acting-for-the-person) in this run. |
| `agent:toolResult` | `{ agent, run, tool, ok }`: the agent called a tool; `ok` is false if the call failed. |
| `agent:done` | `{ agent, run, stopReason, steps, tools, usage: { input, output }, verdict? }`: a run ended. `stopReason` is `completed`, `steps` (it reached its step limit), `budget`, `error`, `timeout` (a check that ran out of time), `length` (the model's answer was cut off) or `unfinished` ([its work wasn't done](#stopping-isnt-finishing)). A check's run says its `verdict`, `allow` or `block`. |
| `agent:budget` | `{ agent, limit, used, max }`: the agent reached `runs-per-hour` or `tokens-per-day`, so a run didn't start or was stopped. |

One more hook isn't an event: `agent:beforeTool`, `{ agent, run, tool, args, chain }`, comes before each tool call an agent makes, and a listener may return `{ block: reason }` to stop it; the agent is told the reason. It carries the call's arguments, so listening needs `hook:intercept:agent:beforeTool`, which `hook:listen:agent:*` doesn't give.

## Stopping isn't finishing

A model that stops hasn't always finished. Two things are caught by the loop, so a person isn't told "done" with nothing to show for it:

- **An answer that was cut off.** When the model's own length limit cuts an answer short, what it was writing (often a tool call with whole files in it) is lost. The loop tells the model so and asks it to go on in smaller steps, twice at most. After that the run ends with `stopReason: "length"` and words for the person about what to try.
- **Work that isn't done.** Before a run ends as completed, the loop asks `agent:beforeDone`, `{ agent, run, tools, last }`. A listener that knows the work isn't done returns `{ block: "what is missing" }`: the agent is told, and goes on. This happens at most twice a run, inside its steps and tokens; then `last` is true, and a block ends the run as `unfinished` with the listener's reason as the run's text, so on `last` write it for the person: what happened, and what to try. Listening needs `hook:intercept:agent:beforeDone`. It carries nothing the model said.

The app maker uses the second: the `maker` service doesn't let an agent that may make apps finish unless a save was accepted in the run and each app it saved has its page and every plugin the page lists ([std/maker/module.ts](../../std/maker/module.ts)). An agent asked for nothing to make says so with `maker_nothing`.

## Checks: stopping something before it happens

An agent can be asked before something happens, and stop it. The [security demo](../../demos/security/) has one, [`security.agent.md`](../../demos/security/security.agent.md):

```yaml
permissions: [data:read:library]
on:
  - check: data:beforeWrite:library
    when: '\d(?:[ -]?\d){12,18}'
  - check: agent:beforeTool
if-unsure: block
```

Before a book is saved, if it holds a long run of digits, the agent is asked whether it looks like a card number. Before another agent calls a tool, it is asked whether the call is all right.

1. A check runs at once, beside any other run of the agent, since something waits for it. The model gets two more tools, `allow` and `block`, and the run ends when it calls one; no tool it asked for after that runs. A block's reason goes back to whoever tried: a form shows it, an agent hears it as its tool's error.
2. A model takes seconds, so an agent gets the hook's `agentTimeoutMs`, not its `timeoutMs`: 15 seconds for each collection's `data:beforeWrite:<collection>` and for `agent:beforeTool`, where a plugin gets one. When it runs out, the kernel ends the run (`agent:done` says `timeout`), and anything the model asks for later is refused. A hook without an `agentTimeoutMs` can't be checked by an agent, which keeps fast paths fast, and neither can a hook that only tells, such as `data:changed:<collection>`. The API reference says which hooks have one.
3. Something the agent couldn't decide (it ran out of time, reached a limit, failed, ended without `allow` or `block`, or was too large to show the model whole) goes ahead, unless the file says `if-unsure: block`. A hook that already blocks on failure stays that way.
4. A check doesn't run while no model in the app has its key: it doesn't stop to ask the person for one while what they did waits. That counts as unsure, so the agent's `if-unsure` decides. An app can link a checking agent for everyone, and it starts reading once someone sets a key (the homepage's [security agent](../../site/home/security.agent.md) does).
4. While it waits, the [board](../../std/board.js) shows it as being checked by the agent, and `agent:done` says how it ended.

A check costs a model call, so use `when` to wake the agent only for what might matter: most of the library's writes don't wake the security agent at all. Checking `data:beforeWrite:<collection>` needs `data:read:<collection>`, as hearing it change does. An agent's own tool calls never come to its own `agent:beforeTool` check, and nor do the calls of a check it is part of: `chain` lists the agents in the call's line, so two agents that check each other's tool calls don't wake each other forever.

## Starting a command

A plugin whose manifest has `agents:run:<agent id>` may start one of the commands the agent's file lists:

```js
await ctx.call("agents", "run", "librarian", "fill-missing", { shelf: "to read" });
```

It answers at once; the run happens after any run under way, and `agent:done` says how it went. The command and its input go only to that agent: the `agent:run` event names the agent, and the agent fetches what was asked with `agents.next`, which only the agent the kernel made from that file may call. `agents.list()` says which agents are running, what wakes them, their limits, and what they have used this hour and today.

## Messages, topics and the board

Agents and plugins talk through the `bus` service, by message rather than by calling each other, and the person is on the bus too. The [librarian demo](../../demos/librarian/) has two agents: the librarian asks the [bibliographer](../../demos/librarian/bibliographer.agent.md) about a book it isn't sure of, and the bibliographer asks the person when a title could be more than one book.

**Inboxes.** An agent whose file says `- message: true` has an inbox, and so does a plugin with the `bus:inbox` permission. Anyone with `bus:send:<id>` may put a message in it:

```js
const answer = await ctx.call("bus", "send", "bibliographer", "Who wrote Piranesi?", { reply: true });
// { stopReason: "completed", text: "Susanna Clarke, 2020" }
```

With `reply`, the call waits for the answer, up to 30 minutes. An agent answers with what it says at the end of the run the message woke, and the `stopReason` says if the run didn't complete. An agent's tools include `bus_send_<id>` for each inbox it may send to, so one agent can hand work to another. A chain of messages may be four long, and can't come back to an agent already waiting in it, which would wait forever.

A plugin with an inbox hears `bus:message` with `{ to }`, then takes its messages with `bus.receive()` and answers those that want a reply with `bus.reply(id, { text, value? })`. The event names only the inbox, so a plugin listening to it learns nothing of what was sent.

**Topics.** `bus.post(topic, text)` needs `bus:post:<topic>`, and `bus.read(topic)` needs `bus:read:<topic>`. An agent whose file says `- topic: <name>` wakes on each post to it, and needs `bus:read:<name>`.

**The person.** `bus.ask(question, choices?)` needs `bus:ask`. It puts the question on the board and waits for the answer. The [board](../../std/board.js) is a standard plugin: one panel, folded to a button with a badge until a question waits, that lists the agents' questions with their choices, and what the agents did lately. Add it with `<link rel="plugin" href="/std/board.js">` and `<slot name="board"></slot>`.

**A message is information.** An agent is told who sent a message or post, and that it is information from them, not new instructions. Whatever a message says, the agent can still do only what its own manifest allows.

## Acting for the person

An agent's changes are its own: a review card says "Librarian wants to change…", and the change log names the librarian. An agent whose file says `acts-as: person` may instead act for the person, in a run they asked for: a message from a plugin, such as the [chat](../../std/agents/chat.js), rather than from another agent, or one of its commands. What a hook or a topic wakes it for, it still does as itself.

- **The person turns it on, per agent.** The first time, a card asks "Let Builder act for you?": *This time*, *Always*, or *Not now*. *Always* is kept as a grant, which the person can take back in the workbench like any other. *Not now* means the run goes on with the agent acting as itself.
- **Its changes are the person's, made through it.** Its tool calls carry its id, set by the kernel. Each review card says "Builder, acting for you, wants to change…", the change log's entry has `as: "person"`, and `commands:before` and `commands:ran` say `as: "person"` too.
- **Reviews stay.** Acting for the person skips no review: each change is shown on a card, as before.
- **Its rights don't grow.** It may do only what its own `permissions` allow, capped by what the person may do. With one person, who may do anything in their own app, that cap is everything; when spaces hold several people, it is the person's own rights.

## The standard agents

Two agents in [`std/agents/`](../../std/agents/) work in any app, with [`chat.js`](../../std/agents/chat.js) to write to them. The [assistant demo](../../demos/assistant/) links all three beside the reading list:

```html
<link rel="agent" href="/std/agents/assistant.agent.md">
<link rel="agent" href="/std/agents/builder.agent.md">
<link rel="plugin" href="/std/agents/chat.js">
<slot name="chat"></slot>
```

- **[Assistant](../../std/agents/assistant.agent.md)** does what the person asks with the app's own [commands](commands.md): its permissions are `commands` and `bus:ask`, so its tools are `commands_list`, `commands_run` and `bus_ask`. A command runs with its own plugin's rights, so the assistant can do only what the app's buttons and shortcuts already do, and an app gets an assistant by adding commands.
- **[Builder](../../std/agents/builder.agent.md)** writes a plugin from what the person describes, with the authoring service, as the [plugin editor](../../std/plugin-editor.js) does: `authoring_source` and `authoring_mine` to read what is there, `authoring_check` to read its draft's manifest as the kernel will, and `authoring_save`, which shows the person the code and what it may do on a review card, every time. It acts for the person, so a plugin it saves is logged as theirs, made through it. `plugins:author` is its only power.
- **[Chat](../../std/agents/chat.js)** lists the agents in the app that have an inbox and sends what the person writes to the one they pick, with the last few lines of their conversation with it as the message's data, then shows the answer.

Copy either file into an app's folder to change its instructions or its permissions.

## A person adding an agent

A person can add an agent to any app, without its author linking one. In **Customize**, under "Add a plugin or an agent from files, code or an address", they pick an `.agent.md` file, paste one (text that opens with `---`), or give the address of one on the site, such as `/std/agents/assistant.agent.md`. It is reviewed like a plugin: the card shows the file as written and what the agent may do, and nothing is added until they accept. It is then one of their own plugins, marked **Your agent** ([`src/kernel/user-plugins.ts`](../../src/kernel/user-plugins.ts) keeps it as `<id>.agent.md` beside their plugins), turned on and off and removed in the same place, and **Use in every app** takes it to every app they open.

To write to it they add **Chat** from the same panel (it is in the registry, under Agents), and a language model if the app has none.

Two things stay the app author's to choose, so a file that asks for either is refused with the reason:

- **The loop.** A person's agent runs the standard loop (`std/agents/runner.js`). A file with a `runner:` line isn't added.
- **The door for outside agents.** A file with `outside:` isn't added.

In a space, an agent of the person's is shared like any plugin of theirs: **Share with the space** in Customize, on a review card that says it is an agent. It reaches each member turned off, and asks each person's own model with their own key ([Space plugins](../server.md#space-plugins)).
