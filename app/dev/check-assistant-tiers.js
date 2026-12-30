#!/usr/bin/env node
// Every write tool of the MCP server has exactly one approval tier (ADR 0008), and the tier is a
// fact of the catalog action, not a name in a list.
//
// A tool is a catalog action (`src/core/commands/catalog/`). Its tier is DERIVED from the action's
// own fields (`catalogToolTier` in `write-tiers.ts`): `effects: 'read'` has none, `approval: true`
// is approval, a `personOnly` action is never offered, everything else is autonomous. That
// derivation returns one tier by construction, so what this gate pins is the part a person must
// decide on purpose: WHICH actions are approval-gated and WHICH are never offered. Adding one to
// either set, or changing a flag that moves an action between them, fails here until the set
// below says so in the same commit.
//
// It reads the catalog by source text, like the other `check:*` gates (node cannot load the
// TypeScript catalog). Red when:
//   - an action's name or `effects` cannot be read (a tool this scan cannot see is one it cannot tier),
//   - a write is both `approval` and `personOnly` (two tiers),
//   - `neverUnattended` is set on an action nothing holds back (no `approval`, no `selfQueueing`),
//   - the approval set or the never-offered set differs from the one pinned here.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = new URL('..', import.meta.url).pathname;
const CATALOG_DIR = join(ROOT, 'src/core/commands/catalog');

/** The writes the person decides, at every autonomy level above `full`. Keep sorted. */
const APPROVAL = [
    'cancel_outgoing_invoice',
    'cancel_qonto_invoice',
    'delete_receipt',
    'finalize_outgoing_invoice',
    'finalize_qonto_invoice',
    'lock_period',
    'merge_duplicate_invoices',
    'request_submission',
    'send_qonto_invoice',
    'send_recurring_invoice_email',
    'write_deadlines_ics',
    'write_recurring_invoices_ics',
    'write_revenue_listing',
];

/** The writes never offered to an agent: only the person runs them. Keep sorted. */
const NEVER_OFFERED = [
    'acknowledge_privacy',
    'analyze_receipt',
    'append_anlagegut',
    'apply_entity_setup',
    'config_migrate',
    'connect_fints',
    'connect_qonto',
    'decide_approval_request',
    'delete_mailbox_password',
    'init_archive_key',
    'manage_elster_pin',
    'pair_device',
    'patch_entity_section',
    'patch_user_settings',
    'restore_backup',
    'revoke_device',
    'join_device',
    'become_main_device',
    'discard_pending_change',
    'rotate_archive_key',
    'save_app_settings',
    'save_entity_dms',
    'save_entity_invoicing',
    'save_eric_home',
    'save_keystore_path',
    'save_mailbox_password',
    'set_shared_folder',
    'fetch_prefilled_data',
    'send_tax_office_message',
    'settle_tax_office_message',
    'setup_eric',
    'sign_off_filing',
    'submit_filing',
    'update_device',
];

const actions = [];
const unreadable = [];
for (const file of readdirSync(CATALOG_DIR).filter((f) => f.endsWith('.ts') && f !== 'group.ts')) {
    const chunks = readFileSync(join(CATALOG_DIR, file), 'utf-8')
        .split(/\bdefine(?:Catalog)?Action\(\{/)
        .slice(1);
    for (const chunk of chunks) {
        const name = /^\s*name:\s*'([^']+)'/m.exec(chunk)?.[1];
        const effects = /^\s*effects:\s*'(read|local|external)'/m.exec(chunk)?.[1];
        // A read built by a factory takes its name as a variable; a read has no tier to pin.
        if (!name && effects === 'read') continue;
        if (!name || !effects) {
            unreadable.push(`${file}: ${chunk.slice(0, 50).replace(/\s+/g, ' ')}`);
            continue;
        }
        const flag = (key) => new RegExp(`^\\s*${key}:\\s*true`, 'm').test(chunk);
        actions.push({
            name,
            effects,
            approval: flag('approval'),
            personOnly: flag('personOnly'),
            selfQueueing: flag('selfQueueing'),
            neverUnattended: flag('neverUnattended'),
        });
    }
}

const problems = [];
for (const line of unreadable) problems.push(`action with a name or effects this gate cannot read: ${line}`);
for (const a of actions) {
    if (a.effects === 'read') continue;
    if (a.approval && a.personOnly) problems.push(`in two tiers (approval and person-only): ${a.name}`);
    if (a.neverUnattended && !a.approval && !a.selfQueueing) {
        problems.push(`never-unattended but nothing holds it back (no approval, no selfQueueing): ${a.name}`);
    }
}

const writes = actions.filter((a) => a.effects !== 'read');
const approval = writes
    .filter((a) => a.approval)
    .map((a) => a.name)
    .sort();
const neverOffered = writes
    .filter((a) => a.personOnly)
    .map((a) => a.name)
    .sort();
for (const [label, found, pinned] of [
    ['approval', approval, APPROVAL],
    ['never offered', neverOffered, NEVER_OFFERED],
]) {
    for (const name of found)
        if (!pinned.includes(name)) problems.push(`${label}, but not pinned in this gate: ${name}`);
    for (const name of pinned)
        if (!found.includes(name)) problems.push(`pinned as ${label}, but no such write: ${name}`);
}

if (problems.length > 0) {
    console.error('check:assistant-tiers FAILED — the catalog and the pinned tier sets disagree:');
    for (const p of problems) console.error(`  - ${p}`);
    console.error(
        'Decide the tier on the action (approval / personOnly) and pin it in dev/check-assistant-tiers.js (docs/adr/0008-assistant-autonomy-and-approvals.md).',
    );
    process.exit(1);
}
console.log(
    `check:assistant-tiers: ${writes.length} write actions, ${approval.length} approval, ${neverOffered.length} never offered.`,
);
