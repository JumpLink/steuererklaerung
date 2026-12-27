/**
 * <BhSteuerThemaGroup> — the questions of one topic of the tax assistant, and what the answers come to.
 *
 * It knows the kinds of questions and no tax rule: which question follows, what the answers mean and how they
 * are stored all come from the topic ({@link IntakeTopic}). Nothing is stored before "Apply".
 */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import Gtk from '@girs/gtk-4.0';

import type { IntakeContext, IntakeTopic } from '../../../core/elster/est-intake-topics.ts';
import { aktiveFragen, type IntakeQuestion } from '../../../core/elster/est-intake.ts';
import type { EstConfig, EstKind } from '../../../core/config/schema/est.ts';
import { errorText } from '../error-text.ts';
import { _, _p } from '../i18n.ts';
import { Formular } from './einstellungen/formular.ts';
import Template from './steuer-thema-group.blp?template';
import { markup } from './util.ts';

const MONTHS = (): string[] => [
    _p('month', 'January'),
    _p('month', 'February'),
    _p('month', 'March'),
    _p('month', 'April'),
    _p('month', 'May'),
    _p('month', 'June'),
    _p('month', 'July'),
    _p('month', 'August'),
    _p('month', 'September'),
    _p('month', 'October'),
    _p('month', 'November'),
    _p('month', 'December'),
];

/** The IdNr stays out of sight. */
const nameOf = (kind: EstKind): string => (kind.nachname ? `${kind.vorname} ${kind.nachname}` : kind.vorname);

type Answers = Record<string, unknown>;

export class BhSteuerThemaGroup extends Adw.PreferencesGroup {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhSteuerThemaGroup',
                Template,
                InternalChildren: ['child', 'children', 'preview', 'apply'],
            },
            this,
        );
    }

    declare private _child: Adw.ComboRow;
    declare private _children: Gtk.StringList;
    declare private _preview: Adw.ActionRow;
    declare private _apply: Adw.ButtonRow;

    private readonly answers: Answers = {};
    private kindIdnr: string | undefined;
    private questions: Gtk.Widget[] = [];
    private readonly kinder: readonly EstKind[];

    /** The answers are kept here until they are applied, so a change writes nothing but {@link answers}. */
    private readonly form = new Formular(
        { isFilling: () => false, banner: () => {}, saveWith: (keep) => void keep() },
        false,
    );

    constructor(
        private readonly topic: IntakeTopic,
        private readonly year: number,
        private readonly est: EstConfig | undefined,
        private readonly apply: (answers: Answers, context: IntakeContext) => void,
    ) {
        super();
        this.set_title(markup(topic.titel));
        this.set_description(markup(topic.beschreibung));
        this._child.set_visible(topic.proKind);
        this.kinder = est?.kinder ?? [];
        this._children.splice(1, 0, this.kinder.map(nameOf));
        this.form.choice(this._child, 0, (i) => {
            this.kindIdnr = this.kinder[i - 1]?.idnr;
            this.showPreview();
        });
        this.showQuestions();
    }

    private context(): IntakeContext {
        return { year: this.year, kindIdnr: this.kindIdnr, est: this.est };
    }

    /** The questions the answers so far lead to. */
    private showQuestions(): void {
        for (const row of [...this.questions, this._preview, this._apply]) this.remove(row);
        const { fragen } = this.topic;
        const gates = new Set(fragen.map((question) => question.wennId));
        this.questions = aktiveFragen(fragen, this.answers).map((question) =>
            this.questionRow(question, (answer) => {
                this.answers[question.id] = answer;
                if (gates.has(question.id)) this.showQuestions();
                else this.showPreview();
            }),
        );
        for (const row of [...this.questions, this._preview, this._apply]) this.add(row);
        this.showPreview();
    }

    private showPreview(): void {
        try {
            const { ergebnis, hinweise } = this.topic.vorschau(this.answers, this.context());
            this._preview.set_subtitle([ergebnis, ...hinweise.map((hint) => `• ${hint}`)].join('\n'));
        } catch (err) {
            this._preview.set_subtitle(errorText(err));
        }
    }

    private _onApply(): void {
        this.apply(this.answers, this.context());
    }

    // ── One question ──────────────────────────────────────────────────────────────────────────────

    private questionRow(question: IntakeQuestion, changed: (answer: unknown) => void): Gtk.Widget {
        const words = { title: markup(question.frage), subtitle: markup(question.hilfe ?? '') };
        const answer = this.answers[question.id];
        switch (question.typ) {
            case 'boolean': {
                const row = new Adw.SwitchRow(words);
                this.form.toggle(row, answer === true, changed);
                return row;
            }
            case 'zahl': {
                const digits = question.nachkomma ?? 0;
                const adjustment = digits
                    ? new Gtk.Adjustment({ lower: 0, upper: 10_000_000, stepIncrement: 0.01, pageIncrement: 100 })
                    : new Gtk.Adjustment({ lower: 0, upper: 99, stepIncrement: 1, pageIncrement: 10 });
                const row = new Adw.SpinRow({ ...words, digits, adjustment });
                this.form.number(row, Number(answer ?? 0), (n) => changed(digits ? n : Math.round(n)));
                return row;
            }
            case 'monat': {
                const month = typeof answer === 'string' ? Number(answer.slice(5, 7)) : 0;
                return this.choiceRow(words, [_('— (open)'), ...MONTHS()], month, (i) =>
                    changed(i ? `${this.year}-${String(i).padStart(2, '0')}` : undefined),
                );
            }
            case 'kind': {
                const chosen = this.kinder.findIndex((kind) => kind.idnr === answer) + 1;
                return this.choiceRow(words, ['—', ...this.kinder.map(nameOf)], chosen, (i) =>
                    changed(this.kinder[i - 1]?.idnr),
                );
            }
            case 'auswahl': {
                const options = question.optionen ?? [];
                // The first choice is what the row shows, so it is the answer until another one is picked.
                if (answer === undefined) this.answers[question.id] = options[0]?.wert;
                const chosen = options.findIndex((option) => option.wert === answer);
                return this.choiceRow(
                    words,
                    options.map((option) => option.label),
                    chosen,
                    (i) => changed(options[i]?.wert),
                );
            }
        }
    }

    private choiceRow(
        words: { title: string; subtitle: string },
        labels: string[],
        chosen: number,
        write: (index: number) => void,
    ): Adw.ComboRow {
        const row = new Adw.ComboRow({ ...words, model: Gtk.StringList.new(labels) });
        this.form.choice(row, chosen, write);
        return row;
    }
}
