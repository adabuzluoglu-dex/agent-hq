# Security

Agent HQ runs commands, drives a browser and holds API keys on its users' computers, so security reports matter a lot here. Thank you for taking the time.

## Supported versions

| Version | Security fixes |
|---|---|
| The [latest release](https://github.com/adabuzluoglu-dex/agent-hq/releases/latest) | ✅ |
| Anything older | ❌ Please update |

Version numbers restarted at 0.12, so 1.0 and 1.1 are *older* than 0.x. The release marked "Latest" on GitHub is the newest.

## Report a problem

**Please don't open a public issue for a security problem.**

Use **[Security › Report a vulnerability](https://github.com/adabuzluoglu-dex/agent-hq/security/advisories/new)**. Only the maintainer sees it. If the form isn't available, open an issue that says only that you have a security report, without any details, and you'll be given a private way to send it.

Please include:

- the version (open http://localhost:3000/healthz) and the operating system
- what an attacker could do, and what they need for it
- the steps to repeat it, or a small proof of concept
- logs, with your keys and personal details removed

## What happens next

This is a small project, so these are goals and not guarantees: an answer within 7 days, and a fix or a plan within 30. We'll agree with you on when to publish it, and credit you unless you'd rather not. There is no bug bounty.

## What counts

Of special interest:

- getting past the access code, a sign-in, a role or an API key's limits
- another website or device making Agent HQ act (it listens only on this computer by default, and refuses POST requests that aren't JSON)
- a page or a document that makes an agent skip the approval before sending, buying, deleting or running a command
- reading API keys, passwords or files outside what an agent was given
- a package or a download that isn't checked as it should be

Usually not a vulnerability:

- wrong or strange answers from a model that lead to no unapproved action
- what happens after you allowed an action, or switched approvals off
- someone who already controls your user account on the computer
- problems in Ollama, Chrome or another program: please report those to their makers

## Staying safe

- Keep the default (`HOST=127.0.0.1`) unless you need other devices. If you do, use **Server › Access** with HTTPS and run its security check-up.
- Leave the browser on *ask first*, and sites with money switched off for the team.
- Start autonomous work with few permissions and a low limit of steps a day.
