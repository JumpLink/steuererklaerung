# Implementation plan

What gets built next, in this order. Decided by the owner on 2026-12-24: sync between instances
first, with exactly one main device. The model and its reasons are in
[ADR 0006](adr/0006-primary-and-secondary-instances.md); this file only holds the steps, so a
finished step is removed here once its pull request is merged.

One step is one pull request with its tests, its docs and the German catalogue where the UI changes.

## 1. Sync between instances (#293)

The roles, joining, writing from a copy and the desktop app are done; the ADR describes them.

**Later:** states as deltas, less data on a phone, a storage mailbox (folder, WebDAV, S3), WebRTC.

## 2. Receipt scanner (#358)

Done in the desktop app (photos, camera on Linux, network scanners over eSCL) and in the Android app
(camera, photos), both with `packages/scan`. Later: suggest amount and date from the text without AI.

## 3. Backlog

#295 (a host-installed Claude Code from the Flatpak), #159, #158 (objections, receipts through ERiC),
#63 to #66 (ELSTER mailbox and data retrieval), #55 (ARM), #61 (edition badges), #92, #161.
