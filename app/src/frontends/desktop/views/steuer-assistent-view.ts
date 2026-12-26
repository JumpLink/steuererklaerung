/**
 * <BhSteuerAssistentView> — questions in plain words that lead to a deduction in the private income tax return.
 *
 * It offers the topics of {@link intakeTopics} and stores the answers of one through the topic itself; the tax
 * rules are all there.
 */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import { intakeTopics, type IntakeContext, type IntakeTopic } from '../../../core/actions/elster/est-intake-topics.ts';
import { appSession } from '../data/session.ts';
import type { AppEntity } from '../entities.ts';
import { errorText } from '../error-text.ts';
import { _ } from '../i18n.ts';
import Template from './steuer-assistent-view.blp?template';
import { BhSteuerThemaGroup } from './steuer-thema-group.ts';

export class BhSteuerAssistentView extends Adw.Bin {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhSteuerAssistentView',
                Template,
                InternalChildren: ['toasts', 'page', 'topics', 'titles'],
            },
            this,
        );
    }

    declare private _toasts: Adw.ToastOverlay;
    declare private _page: Adw.PreferencesPage;
    declare private _topics: Adw.ComboRow;
    declare private _titles: Gtk.StringList;

    private entity: AppEntity | null = null;
    private year = 0;
    private questions: BhSteuerThemaGroup | null = null;

    reload(entity: AppEntity, year: number): void {
        // Without an entity the choice below shows nothing yet.
        this.entity = null;
        this._titles.splice(
            0,
            this._titles.get_n_items(),
            intakeTopics().map((topic) => topic.titel),
        );
        this._topics.set_selected(0);
        this.entity = entity;
        this.year = year;
        this._onTopic();
    }

    private _onTopic(): void {
        const { entity } = this;
        const topic = intakeTopics()[this._topics.get_selected()];
        if (!entity || !topic) return;
        if (this.questions) this._page.remove(this.questions);
        this.questions = new BhSteuerThemaGroup(topic, this.year, entity.id, entity.est?.kinder ?? [], (...answers) =>
            this.applyAnswers(topic, ...answers),
        );
        this._page.add(this.questions);
    }

    private applyAnswers(topic: IntakeTopic, answers: Record<string, unknown>, context: IntakeContext): void {
        if (topic.proKind && !context.kindIdnr) {
            this.say(_('Please pick a child first.'));
            return;
        }
        try {
            const { ergebnis } = topic.anwenden(answers, context);
            appSession().invalidate(context.entityId);
            this.say(`✓ ${topic.titel}: ${ergebnis}`);
        } catch (err) {
            this.say(errorText(err));
        }
    }

    private say(message: string): void {
        this._toasts.add_toast(new Adw.Toast({ title: message, timeout: 4 }));
    }
}
