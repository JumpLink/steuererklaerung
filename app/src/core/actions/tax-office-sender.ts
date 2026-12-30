/** Who a message to the tax office comes from, taken from the settings of the workspace. */

import { loadManifest, resolveEntities, type EstConfig, type ResolvedEntity } from '../config/index.ts';
import { splitPersonName } from '../elster/est-xml.ts';
import type { MessageSender } from '../elster/tax-office-message.ts';
import { _, fmt } from '../lib/i18n.ts';

export interface SenderSettings {
    sender: MessageSender;
    /** The ELSTER settings the message goes out with. */
    herstellerId?: string;
    datenLieferant?: string;
    ericHome?: string;
    keystorePath?: string;
}

/** "Musterstraße 12a" → street and number, for settings that keep them in one field. */
function streetAndNumber(street = '', number?: string): { street: string; houseNumber?: string } {
    if (number) return { street, houseNumber: number };
    const m = /^(.*?)\s+(\d+\s*[a-zA-Z]?)$/.exec(street.trim());
    return m ? { street: m[1], houseNumber: m[2] } : { street };
}

function personSender(person: EstConfig['person'], taxNumber: string | undefined): MessageSender {
    const { vorname, nachname } = splitPersonName(person);
    return {
        person: 'natural',
        taxNumber: taxNumber ?? '',
        idNumber: person.steuer_id,
        firstName: vorname,
        lastName: nachname,
        birthDate: person.geburtsdatum,
        ...streetAndNumber(person.strasse, person.hausnummer),
        zip: person.plz,
        city: person.ort,
        phone: person.telefon,
    };
}

/**
 * The person behind a business of one: the only one the workspace keeps an income tax return for. Two of
 * them (a couple) leave open whose business it is, and that is not guessed.
 */
function ownerOf(entity: ResolvedEntity, all: readonly ResolvedEntity[]): EstConfig['person'] {
    const people = all.filter((e) => e.est && e.demo === entity.demo).map((e) => e.est!.person);
    if (people.length !== 1) {
        throw new Error(
            fmt(_('It is not clear who “{name}” belongs to. Its message has to be sent in Mein ELSTER.'), {
                name: entity.name,
            }),
        );
    }
    return people[0];
}

/**
 * The ERiC and the certificate of the business a person runs alone. The income tax settings have none of
 * their own, and it is the same person's. With two people or two certificates it stays open.
 */
function ownBusiness(
    person: ResolvedEntity,
    all: readonly ResolvedEntity[],
): Pick<SenderSettings, 'ericHome' | 'keystorePath'> {
    if (all.filter((e) => e.est && e.demo === person.demo).length !== 1) return {};
    const businesses = all.flatMap(({ elster, demo }) =>
        elster && demo === person.demo && elster.gesellschafter.length < 2 ? [elster] : [],
    );
    const only = (paths: (string | undefined)[]) => {
        const distinct = [...new Set(paths.filter(Boolean))];
        return distinct.length === 1 ? distinct[0] : undefined;
    };
    return {
        ericHome: only(businesses.map((b) => b.eric_home)),
        keystorePath: only(businesses.map((b) => b.keystore_path)),
    };
}

export function taxOfficeSender(entityId: string): SenderSettings {
    const all = resolveEntities(loadManifest());
    const entity = all.find((e) => e.id === entityId);
    if (!entity) throw new Error(fmt(_('There is no “{id}” in this workspace.'), { id: entityId }));
    const { elster, est } = entity;
    if (est) {
        return {
            sender: personSender(est.person, est.person.steuernummer),
            herstellerId: est.hersteller_id,
            datenLieferant: est.datenlieferant ?? est.person.name,
            ...ownBusiness(entity, all),
        };
    }
    if (!elster) {
        throw new Error(
            fmt(_('“{name}” has no ELSTER settings, so it cannot write to the tax office.'), { name: entity.name }),
        );
    }
    const shared = {
        herstellerId: elster.hersteller_id,
        datenLieferant: elster.datenlieferant ?? elster.betrieb?.name,
        ericHome: elster.eric_home,
        keystorePath: elster.keystore_path,
    };
    if (elster.gesellschafter.length < 2) {
        return { ...shared, sender: personSender(ownerOf(entity, all), elster.tax_number) };
    }
    const { betrieb } = elster;
    return {
        ...shared,
        sender: {
            person: 'other',
            taxNumber: elster.tax_number,
            lastName: betrieb?.name ?? entity.name,
            ...streetAndNumber(betrieb?.strasse, betrieb?.hausnummer),
            zip: betrieb?.plz,
            city: betrieb?.ort,
        },
    };
}
