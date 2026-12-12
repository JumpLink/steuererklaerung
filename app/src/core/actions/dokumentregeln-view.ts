/**
 * The Dokumentregeln as an agent reads them (issue #304, step 2c, PR 4): the rules of an entity
 * with each rule in one German line, the origin of a receipt's values, and the one-rule write.
 *
 * These were the logic of the hand-written `list_document_rules`, `get_document_origin` and
 * `add_document_rule` MCP tools.
 */

import { resolveWorkspaceEntities } from '../config/accessors.ts';
import { herkunftSatz, regelZeile, type DokumentRegel } from '../dokumentregeln/regeln.ts';
import { _, fmt } from '../lib/i18n.ts';
import { loadDokumentRegeln, rememberDokumentRegel } from './dokumentregeln.ts';
import { resolveEntityDms } from './link-candidates.ts';
import { paperlessZuordnungForEntity } from './paperless/zuordnung.ts';

function dmsTypeOf(entityId: string): 'paperless' | 'builtin' {
    const entity = resolveWorkspaceEntities([]).find((e) => e.id === entityId);
    if (!entity) throw new Error(fmt(_('Unknown entity “{id}”.'), { id: entityId }));
    return entity.dms?.type === 'paperless' ? 'paperless' : 'builtin';
}

/** The entity's rules, each with `zeile`, the rule in one German line. */
export function listDokumentRegelnView(entityId: string) {
    const dms = dmsTypeOf(entityId);
    return {
        entity: entityId,
        dms,
        regeln: loadDokumentRegeln(entityId).map((r) => ({ ...r, zeile: regelZeile(r) })),
    };
}

/** Add one rule, or update the rule with the same pattern; the answer carries the rule as a line. */
export function rememberDokumentRegelView(entityId: string, regel: DokumentRegel) {
    const res = rememberDokumentRegel(entityId, regel);
    return { ...res, zeile: regelZeile(res.rule) };
}

/**
 * Where a receipt's values came from. Built-in DMS: the stored rule, a fact. Paperless: its own
 * rules re-run against the text (a guess, the answer says so).
 */
export async function documentOrigin(entityId: string, documentId: string) {
    if (dmsTypeOf(entityId) === 'paperless') {
        return paperlessZuordnungForEntity(entityId, Number(documentId));
    }
    const doc = await resolveEntityDms(entityId).provider.get(documentId);
    if (!doc) throw new Error(fmt(_('Receipt {id} was not found.'), { id: documentId }));
    return {
        document_id: doc.id,
        kopf: doc.ruleOrigin ? herkunftSatz(doc.ruleOrigin) : 'Keine Dokumentregel hat an diesem Beleg etwas gesetzt.',
        regel: doc.ruleOrigin ?? null,
    };
}
