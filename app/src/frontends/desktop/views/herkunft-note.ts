/** What a booking's category rests on (receipt, rule, a person), in two words at the end of a line. */

import type { FigureProvenance, FigureProvenanceSource } from '../../../core/actions/elster/explain.ts';
import { herkunftText } from '../../../core/elster/zu-pruefen.ts';
import { _ } from '../i18n.ts';
import type { RowNote } from './herleitung-row.ts';

const NOTE: Record<FigureProvenanceSource, RowNote> = {
    document: { label: _('via receipt'), css: 'success' },
    rule: { label: _('via rule'), css: 'accent' },
    manual: { label: _('manually'), css: 'dim-label' },
    unclassified: { label: _('unclassified'), css: 'warning' },
};

/** The rule itself is the tooltip. */
export function herkunftNote(provenance: FigureProvenance): RowNote {
    const rule = provenance.matchedRule ? herkunftText(provenance) : provenance.rule;
    return { ...NOTE[provenance.source], tooltip: provenance.source === 'rule' ? rule : null };
}
