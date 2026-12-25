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

Photos, the camera (Linux) and network scanners (eSCL) to a searchable PDF in the desktop app is done
(`packages/scan`, `desktop/scan`, `clients/escl`). Next: the Android app with the same package.

## 3. Backlog

#295 (a host-installed Claude Code from the Flatpak), #159, #158 (objections, receipts through ERiC),
#63 to #66 (ELSTER mailbox and data retrieval), #55 (ARM), #61 (edition badges), #92, #161.
