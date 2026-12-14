# Carbon Readout — Privacy policy

_Last updated: [DATE]_

Carbon Readout is a browser extension that estimates the carbon footprint of the web pages you load, from the amount of data they transfer. This policy explains what it reads, what it keeps, and where that goes.

## The short version

- Everything stays in your browser. Carbon Readout makes no network requests of its own and sends nothing to the developer or anyone else.
- It does not sell, share or transfer data, and it shows no ads.
- The page history behind the assessment is **off until you turn it on**, and you choose how much it keeps and for how long.

## What the extension reads

To measure a page, Carbon Readout reads, for each tab:

- the address of the page and of the files it loads (images, scripts, styles, fonts and so on);
- the size of each file as it crosses the network, and whether it came from the cache.

It does not read page content, form fields, passwords, cookies or anything you type.

## What it keeps, and where

**While you browse (always).** Per-tab and per-window totals — bytes, visits, and which sites they came from — so the badge and the side panel can show figures. These are held in the browser's session storage and are cleared when the browser closes.

**Page history (only if you turn it on).** When you leave a page, the assessment records:

- its address (or, in **Sites only** mode, just the site, such as `https://example.com/`);
- how much it transferred, by file type;
- how many times you visited, and on which days.

This history is stored in the browser's local extension storage, on your device only. It is deleted automatically after the period you choose in the side panel (90 days by default; 30 days, 1 year or never are the other options). Switching to Sites only folds existing records into their sites and deletes the full addresses.

**Site audits (only when you start one).** When you press **Start audit** in the side panel, the extension records the pages of that one site you visit until you press **Stop audit**: each page's address, its size, and its heaviest files with their addresses and sizes. Audits are stored locally, ignore the page-history setting because starting one is an explicit choice, and are kept until you delete them in the audit report.

**Settings.** Your grid intensity, energy options and history choices, stored locally.

## Your controls

In the side panel (⌘⇧E or Ctrl+Shift+E):

- **Page history:** Off, Full addresses, or Sites only.
- **Delete history after:** 30 days, 90 days, 1 year, or never.
- **Clear recorded pages:** deletes the page history immediately.
- **Start audit / Stop audit:** records one site's pages; **Delete audit** in the report removes an audit.
- **Reset this window's session:** clears the session totals.

Removing the extension deletes everything it stored.

## Exports

The assessment and the audit report can download your figures as CSV or JSON. Those files are created on your device at your request; what happens to them afterwards is up to you.

## Permissions, and why

| Permission | Why |
|---|---|
| Access to all websites | To measure the data every page transfers and show the badge on it |
| `webRequest` | To read the size of files the page itself cannot report |
| `storage`, `unlimitedStorage` | To keep totals, settings and the optional history on your device |
| `sidePanel` (Chrome) / sidebar (Firefox) | To show the panel |

## Changes

Changes to this policy will be listed here with a new date, and noted in the extension's changelog.

## Contact

[CONTACT — an email address or web page where people can reach you]
