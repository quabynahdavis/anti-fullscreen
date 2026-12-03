# Privacy and limitations

## Data handling

The extension is designed to have no data path off the machine.

| Property | State |
| --- | --- |
| Analytics / telemetry | None. |
| Network requests made by the extension | None. |
| Remote code or remote config | None. |
| Accounts, sign-in, sync | None. |
| Data leaving the browser | None. |
| Settings storage | `browser.storage.local`, on the local profile only. |

Settings never leave the browser profile. There is no server that could receive
them, no update channel beyond the store's own, and no code fetched at runtime.
The extension's job is to read and patch values in the page; it does not need to
report anything, and it does not.

The `postMessage` handshake is entirely in-page: it carries the settings from the
isolated world to the main world of the same tab. It does not reach the network,
and it does not persist anything.

### What is stored, and where

| Key | Contents | Sensitivity |
| --- | --- | --- |
| `enabled` | Master switch | Low |
| `features` | Six booleans | Low |
| `sites` | Origins you allowed or blocked | **Meaningful** — it reveals which sites you spoof |
| `screenProfile`, `customScreen` | Chosen metrics | Low |

`sites` is the only entry that carries information about your browsing: it lists
origins you deliberately configured. It is still local to the profile. Note that
`storage.local` is not encrypted — anyone who can read your profile directory can
read it, the same as history or cookies. Clearing the extension's data or
uninstalling removes it; the popup's reset button restores defaults but does not
erase the record that settings existed.

### Permissions

The extension needs host access to run content scripts on the pages it patches,
and storage access to keep settings. The authoritative permission list is the
generated manifest — see `scripts/manifest.mjs` and the emitted
`dist/<browser>/manifest.json`. Nothing in the feature set requires a permission
beyond those; if a build asks for more, that is a change worth reviewing.

Because the extension patches page APIs, it can in principle do anything a
content script can do to a page. The mitigation is that the code is small and
auditable, not that the platform restricts it. Read `content/main.js` before
trusting a build you did not produce.

## Threat model

The extension is an obfuscation and convenience tool with a **low** threat
model:

- It is meant to withstand ordinary feature detection: a library checking
  `document.fullscreenEnabled`, a video player checking `visibilityState`, a site
  checking screen dimensions.
- It is **not** meant to withstand a determined adversary: one that compares
  getter identities across realms, inspects stacks, measures rendering, or
  fingerprints extension presence.
- It provides no confidentiality, integrity, or authentication. It hides nothing
  from the browser, the OS, or the network.

Treat every claim in these docs as "the page's own reading changes", not "the
state is now true".

## Hard limits

| Limit | Consequence |
| --- | --- |
| `:fullscreen` CSS pseudo-class | Cannot be spoofed. Styles keyed to it never apply; `getComputedStyle` reveals the truth. See [../features/01-fullscreen.md](../features/01-fullscreen.md). |
| Layout and viewport | `innerWidth`/`innerHeight` stay real, so `screen.width` and the viewport disagree. See [../features/03-screen-metrics.md](../features/03-screen-metrics.md). |
| Real background throttling | The browser still throttles timers, rendering, and compositing. The animation pump is best-effort and does not restore frames. See [../features/04-animation-pump.md](../features/04-animation-pump.md). |
| Page CSP and browser policy | Injection can be blocked by policy, enterprise extension allow-lists, or a hostile environment. When injection does not happen, nothing here can force it. |
| Restricted schemes | `file://`, `about:`, `chrome://`, and extension pages get no content script by default and cannot be configured in the popup. |
| Extension detectability | The bridge `postMessage` channel (`fullscreen-spoofer:v2:9f4c1e7a`) and the patched prototypes are observable. See [../architecture/02-content-script-worlds.md](../architecture/02-content-script-worlds.md). |
| Definition vs identity | Descriptors and `toString` are disguised; getter identity, stacks, and cross-realm comparisons are not. See [../features/06-stealth-hardening.md](../features/06-stealth-hardening.md). |
| Timing side channels | `performance.now()`, event timing, and rendering cadence continue to reflect the real state wherever the extension does not patch them. |
| Non-JS signals | CSS, screenshots, occlusion, `IntersectionObserver`, and network scheduling are outside the extension's reach. |

No combination of settings removes these limits. They are properties of
patching a page from inside a sandboxed script, not bugs to be fixed later.

## Not a guarantee

If a site's business logic depends on real fullscreen or real visibility — a
proctoring tool, an anti-cheat client, a license check, an ad viewability
measurement, a "you must watch this" gate — the extension does not make the
underlying claim true. It changes the signals such a system may read, and a
system designed to resist exactly that will find the inconsistencies documented
above.

This is worth stating plainly because the failure mode is asymmetric: a site that
detects tampering may treat it as a policy violation even if the user's intent
was benign (keeping a dashboard rendering, keeping a video preview alive).

## Responsible use

- **Respect site terms.** Some services prohibit modifying client signals. Using
  the extension there is between you and the service.
- **Do not use it to defeat monitoring you are subject to.** Attendance systems,
  employer device management, exam proctoring, and parental controls are not
  appropriate targets.
- **Do not use it to misrepresent activity for gain** — ad viewability,
  engagement metrics, or licensing checks.
- **Accept the cost.** The animation pump burns CPU and battery in the background
  by design; leave it off unless a specific page needs it.
- **Keep the blast radius small.** Prefer per-site blocks over turning the
  extension on everywhere, and prefer a profile close to your real display over
  an extreme one, because the viewport/screen mismatch is the easiest tell.

## Reporting problems

Because the extension makes no network calls, there is no telemetry to attach to
a bug report. Useful information instead: browser and version, the site's
origin (not the full URL), which feature flags were on, the value read from the
page versus the value read from the isolated world, and whether the descriptor and
`toString` checks from
[../development/03-testing.md](../development/03-testing.md) passed.
