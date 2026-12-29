# Carbon Readout privacy policy

_Last updated: 28 December 2026_

Carbon Readout estimates the carbon footprint of the pages you load from the amount of data they transfer. This is what it reads, what it keeps, and where that goes.

- Everything stays in your browser. Carbon Readout sends nothing to the developer, and makes one kind of network request of its own, only when you ask: **Check green hosting** in an audit report sends that one site's hostname to the Green Web Foundation.
- It does not sell, share or transfer data, and it shows no ads.
- The browsing history behind the Your browsing page is **off unless you turn it on** in Settings, and you choose how much it keeps and for how long.
- It changes one thing in your browser, and only when you start a site audit: it clears the browser's saved files (its cache) for every site, so the audit measures first visits. Cookies, logins and history are never touched.

## What the extension reads

To measure a page, Carbon Readout reads, for each tab:

- the address of the page and of the files it loads (images, scripts, styles, fonts and so on);
- the size of each file as it crosses the network, and whether it came from the cache.

It does not read page content, form fields, passwords, cookies or anything you type.

## What it keeps, and where

**While you browse (always).** Per-tab and per-window totals — bytes, page views, and which sites they came from — so the badge and the side panel can show figures. These are held in the browser's session storage and are cleared when the browser closes.

**Browsing history (only if you turn it on).** When you leave a page, the extension records:

- its address, such as `bbc.com/news` and `bbc.com/sport` (**Every page**), or just the site, `bbc.com` (**Sites only**). Addresses are kept without the part after "?", which can hold search terms or tracking codes: `shop.com/search?q=gift` is kept as `shop.com/search`;
- how much it transferred, by file type;
- how many times you visited, and on which days.

This history is stored in the browser's local extension storage, on your device only. It is deleted automatically after the period you choose in the side panel (90 days by default; 30 days, 1 year or never are the other options). Switching to Sites only merges existing pages into their sites and deletes the pages.

**Site audits (only when you start one).** When you press **Start audit** in the side panel, the extension records the pages of that one site you visit until you press **Stop audit**: each page's address (without the part after "?", as for history), its size, and its heaviest files with their addresses and sizes. An audit's list of heaviest files keeps each file's full address, so a file can be found again. Starting an audit clears the browser's saved files (its cache, for every site, not cookies, logins or history) so the audit measures first visits. Audits are stored locally, ignore the browsing-history setting because starting one is an explicit choice, and are kept until you delete them (see Your controls).

**Site settings (only for sites you audit or present).** A page-weight budget, monthly page views, where visitors are, and the green-hosting result, entered in the audit report (monthly page views also in the meeting view). Stored locally until you clear them (see Your controls). Deleting an audit does not clear them.

**First and returning visit.** **Measure caching** in the side panel reloads the current page twice, once without the cache. The result is kept with the tab, and with the running audit if there is one; the two loads are not added to your browsing history.

**Settings.** Where you are (or your own grid figure), whether to count making devices and networks too, history choices, where the badge sits or whether it is hidden, and the period last chosen on the Your browsing page, stored locally.

## Your controls

In the side panel (⌘⇧E or Ctrl+Shift+E), under **Settings → Your browsing history**:

- **Keep:** Off (the default); **Every page**, which keeps each page you visit (`bbc.com/news` and `bbc.com/sport` separately); or **Sites only**, which keeps one total per site (`bbc.com`) but not which pages.
- **Delete history after:** 30 days, 90 days (the default), 1 year, or never. Shown once browsing history is on.

To delete what it keeps:

- **Clear history,** on the **Your browsing** page (⌘⇧A, or **Your browsing** at the foot of the panel), deletes the browsing history immediately.
- **Reset,** under **This window** in the side panel, clears this window's totals.
- **Delete this audit,** under **This site's settings** at the bottom of an audit report, removes that audit.
- **Clear this site's settings,** in the same place, removes that site's budget, page views, visitor mix and green-hosting result.
- **Removing the extension** deletes everything it stored.

## The green-hosting check

When you press **Check green hosting** in an audit report, the extension asks the Green Web Foundation's public API (`api.thegreenwebfoundation.org`) whether that site's host runs on renewable energy. The request contains the site's hostname, such as `shop.example.com`, and nothing else: no page address, no cookies, no identifier. Your browser's IP address is visible to the Green Web Foundation, as with any web request; their privacy policy is at <https://www.thegreenwebfoundation.org/privacy-statement/>. In Firefox you are asked for permission the first time. Nothing is sent unless you press the button.

## Exports

The Your browsing page and the audit report can download your figures as CSV or JSON. Those files are created on your device at your request; what happens to them afterwards is up to you.

## Permissions, and why

| Permission | Why |
|---|---|
| Access to all websites | To measure the data every page transfers and show the badge on it |
| `webRequest` | To read the size of files the page itself cannot report |
| `storage`, `unlimitedStorage` | To keep totals, settings and the optional history on your device |
| `sidePanel` (Chrome) / sidebar (Firefox) | To show the panel |
| `browsingData` | To clear the browser's saved files when an audit starts, so it measures first visits. Only the cache; never cookies, logins or history |

## Changes and contact

Changes to this policy are made in this file, with a new date at its top. Questions: open an issue at <https://github.com/add0794/carbon-readout/issues>.
