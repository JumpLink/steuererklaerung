/**
 * BhAssistentPanel — the native KI-Assistant docked side panel (v3 design: `bh-ai`).
 *
 * A chat over the active entity-year: it asks the backend (`askAssistant`, the same in-process
 * `answer()` the web uses, Claude Agent SDK) and renders the reply as message bubbles. For a private-
 * ESt entity the assistant may return INTAKE PROPOSALS (§24b, Kinderbetreuung, …) — each rendered as
 * an APPROVE card: the write happens ONLY on the user's „Übernehmen" click (`applyProposal`), never by
 * the model. This is the native half of the approve-to-apply copilot; the model stays proposal-only.
 *
 * GJS-GUI → headless not verifiable (Sandbox Exit 144); build-verified + Devtools-screenshot. Set
 * `STEUER_APP_ASSIST_DEMO=1` to seed a demo conversation + proposal card for screenshotting without a live LLM.
 */

import GObject from '@girs/gobject-2.0';

import Template from './assistent-panel.blp?template';
import GLib from '@girs/glib-2.0';
import Gtk from '@girs/gtk-4.0';

import type { AppEntity } from './entities.ts';
import { _ } from './i18n.ts';
import { errorText } from './error-text.ts';
import { askAssistant } from './data/assistent.ts';
import type { ChatTurn } from '../../core/actions/assistant/chat.ts';
import { appSession } from './data/session.ts';
import { showToast } from './toast.ts';
import { buildProposal, type EstIntakeProposal } from '../../core/actions/elster/est-intake-topics.ts';
import { runAction } from '../../core/commands/catalog/run.ts';
import { assistantExampleIds, type AssistantExampleId } from '../../core/actions/assistant/examples.ts';
import { BhAssistentBeispiel } from './assistent-beispiel.ts';
import { BhAssistentBlase } from './assistent-blase.ts';
import { BhAssistentVorschlag } from './assistent-vorschlag.ts';
import { clearChildren } from './views/util.ts';

/** The chips this panel can offer; ids the core picks but the panel has no text for are left out. */
const EXAMPLE_TEXT: Partial<Record<AssistantExampleId, string>> = {
    'biggest-expenses': _('What were my biggest expenses?'),
    'missing-receipts': _('Which transactions have no receipt yet?'),
    'vat-due': _('How much VAT do I have to pay?'),
    'est-entlastungsbetrag': _('Help me with the Entlastungsbetrag (single-parent allowance).'),
    'est-kinderbetreuung': _('I had childcare costs for my child.'),
    'est-elterngeld': _('I paid back Elterngeld (parental allowance).'),
};

export class BhAssistentPanel extends Gtk.Box {
    private entity?: AppEntity;
    private year = 0;
    private busy = false;
    /** The running conversation, fed back each turn so the assistant can follow up (multi-turn). */
    private turns: ChatTurn[] = [];

    /** Called by the window to hide the panel (the header toggle owns the state). */
    onClose: (() => void) | null = null;
    /** Called after a proposal is applied — the shell re-reads the est snapshot + reloads views. */
    onApplied: (() => void) | null = null;

    declare private _messages: Gtk.Box;
    declare private _scroller: Gtk.ScrolledWindow;
    declare private _entry: Gtk.Entry;
    declare private _context_card: Gtk.Box;
    declare private _context_title: Gtk.Label;
    declare private _context_hint: Gtk.Label;

    static {
        GObject.registerClass(
            {
                GTypeName: 'BhAssistentPanel',
                Template,
                InternalChildren: ['messages', 'scroller', 'entry', 'context_card', 'context_title', 'context_hint'],
            },
            this,
        );
    }

    /** Template handler for the close button. The window owns the visibility. */
    private _onCloseClicked(): void {
        this.onClose?.();
    }

    /** Template handler for both the send button and Enter in the entry. */
    private _onSendClicked(): void {
        void this.onSend();
    }

    /** Point the panel at an entity-year and reset the conversation. */
    setContext(entity: AppEntity, year: number): void {
        this.entity = entity;
        this.year = year;
        this.reset();
    }

    /** Name the currently open view in the context card so the assistant's help is in context (v3 §6). */
    setViewContext(title: string, hint: string): void {
        // One translatable sentence with a placeholder rather than a glued-together label: a
        // translator needs the whole line to choose its word order and its punctuation.
        this._context_title.set_label(title ? _('Context: %s').replace('%s', title) : '');
        this._context_hint.set_label(hint);
        this._context_card.set_visible(!!title);
    }

    // ── UI ──────────────────────────────────────────────────────────────────────────────────────

    /** Reset to the empty state: intro + example prompts (ESt-specific when the entity has an ESt config). */
    private reset(): void {
        clearChildren(this._messages);
        this.turns = []; // new entity/year → fresh conversation
        const hasEst = !!this.entity?.hasEst;
        this.note(
            hasEst
                ? _('Ask me about your figures — or get help entering tax matters. For example:')
                : _('Ask me something about your figures. For example:'),
        );
        const ids = this.entity
            ? assistantExampleIds(this.entity.capabilities, { hasEst, business: this.entity.kind !== 'privat' })
            : (['biggest-expenses', 'missing-receipts'] as const);
        for (const ex of ids.flatMap((id) => EXAMPLE_TEXT[id] ?? [])) {
            const chip = new BhAssistentBeispiel(ex);
            chip.connect('clicked', () => {
                this._entry.set_text(ex);
                void this.onSend();
            });
            this._messages.append(chip);
        }
        if (process.env.STEUER_APP_ASSIST_DEMO && hasEst) this.seedDemo();
    }

    // ── Messaging ───────────────────────────────────────────────────────────────────────────────

    /** A line of the panel itself, between the messages. */
    private note(text: string, css: 'dim-label' | 'error' = 'dim-label'): Gtk.Label {
        const line = new Gtk.Label({ label: text, xalign: 0, wrap: true, cssClasses: [css] });
        this._messages.append(line);
        return line;
    }

    private appendBubble(text: string, mine: boolean): void {
        this._messages.append(new BhAssistentBlase(text, mine));
        this.scrollToEnd();
    }

    private appendProposal(proposal: EstIntakeProposal): void {
        this._messages.append(new BhAssistentVorschlag(proposal, () => this.applyProposal(proposal)));
        this.scrollToEnd();
    }

    private async applyProposal(proposal: EstIntakeProposal): Promise<boolean> {
        const { entity } = this;
        if (!entity) return false;
        const { topicId, titel, answers, kindIdnr, vorschau } = proposal;
        try {
            const { ergebnis } = (await runAction(
                'apply_proposal',
                { proposal: { topicId, titel, answers, kindIdnr, vorschau }, entityId: entity.id, year: this.year },
                { origin: 'desktop' },
            )) as { ergebnis: string };
            appSession().invalidate(entity.id);
            showToast(`✓ ${titel}: ${ergebnis}`);
            this.onApplied?.(); // shell re-reads the est snapshot + reloads the visible view
            return true;
        } catch (err) {
            showToast(errorText(err));
            return false;
        }
    }

    private async onSend(): Promise<void> {
        const question = this._entry.get_text().trim();
        if (!question || this.busy || !this.entity) return;
        this._entry.set_text('');
        this.busy = true;
        // Feed the PRIOR turns back as history (before adding this question), then record both turns.
        const history = [...this.turns];
        this.turns.push({ role: 'user', text: question });
        this.appendBubble(question, true);
        const typing = this.note(_('Assistant is typing …'));
        this.scrollToEnd();
        try {
            const { text: reply, proposals } = await askAssistant(this.entity, this.year, question, history);
            this._messages.remove(typing);
            this.appendBubble(reply, false);
            this.turns.push({ role: 'assistant', text: reply });
            for (const p of proposals) this.appendProposal(p);
        } catch (err) {
            this._messages.remove(typing);
            this.note(errorText(err), 'error');
        } finally {
            this.busy = false;
        }
    }

    /** Seed a demo conversation + a §24b proposal card (STEUER_APP_ASSIST_DEMO) — for GUI screenshots. */
    private seedDemo(): void {
        this.appendBubble(_('I was a single parent with my son from November on.'), true);
        this.appendBubble(
            _(
                'Understood. Then you are entitled to the Entlastungsbetrag für Alleinerziehende (§24b) pro rata for November and December. Here is my suggestion to apply:',
            ),
            false,
        );
        const p = buildProposal(
            'entlastung',
            { alleinstehendMitKind: true, von: `${this.year}-11`, kindIdnr: '00000000000' },
            { entityId: this.entity?.id ?? 'privat', year: this.year },
        );
        if (p) this.appendProposal(p);
    }

    private scrollToEnd(): void {
        GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            const adj = this._scroller.get_vadjustment();
            if (adj) adj.set_value(adj.get_upper());
            return GLib.SOURCE_REMOVE;
        });
    }
}
