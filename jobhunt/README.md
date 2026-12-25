# Job hunt

A phone app and a scheduled assistant that look for remote Korean, interpreting, translation and Hindi language
work, apply where a site allows it, and track every application.

- **App:** https://claude.ai/artifact/VBr3ScXntz2x65nsJNq2yz
- **Assistant:** a scheduled task, four times a day, that follows [`RUNBOOK.md`](RUNBOOK.md)

This repository is public. Contact details, the CV, employment history and saved answers belong in the app's private database,
never here.

## The app

| Tab | What it's for |
|---|---|
| **Today** | Applications sent, what's waiting and why, latest activity |
| **Apply** | Roles that need a person: open one, apply with the prepared answers, mark it, and the next appears. Korean and language work first; other office jobs behind a switch |
| **Tracker** | Every application, with search and status filters |
| **My answers** | Pay, hours, start date, equipment, tools and other facts forms keep asking for, plus a helper for long questions |

**To put it on an iPhone:** open the link in Safari while signed in to Claude, then Share → Add to Home Screen.

**To let someone else save changes:** in the app's Share menu, turn off the public link and invite them by email as an Editor. While the
public link is on, invited people can only look.

## How it works

| Tool | Job |
|---|---|
| `tools/harvest.mjs` | Searches job boards and remote-job sites, drops roles that aren't open to the candidate, removes duplicates, scores the rest |
| `tools/autopilot.mjs` | Opens each form, fills it, and sends it. `--dry` sends nothing. `--prep` fills forms that need a person's last step |
| `tools/apply.mjs` | One form: `inspect` lists its questions, `fill` completes it |
| `tools/sync.mjs` | Moves data between the app's database and a work folder |
| `tools/lib/answers.mjs` | Decides what to say to each question, or that a person has to answer |
| `tools/lib/match.mjs` | Decides which roles are in the field and open to the candidate |
| `tools/lib/pay.mjs` | Reads advertised pay and works out what to quote |

Only roles in the field are sent automatically. The assistant answers from saved facts, leaves a form unsent rather than guess, never
takes tests, never works around a CAPTCHA, never creates accounts, and never repeats an application that may have arrived.

**What limits the numbers.** Most interpreting agencies ask for a login, a code sent by email, a CAPTCHA or a language test. Those can't be
automated honestly, so they are prepared and handed over instead.

## Tests

```bash
cd jobhunt/tools && node --test test/*.test.mjs
```
