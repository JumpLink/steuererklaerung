/**
 * The catalog actions for messages to the tax office. Writing, checking and discarding a draft is open
 * to an agent. Sending is the person's, like the submission of a return, and so is saying what became of
 * a message whose transfer broke off.
 */

import { TAX_OFFICE_MESSAGE_TYPES } from '@steuererklaerung/store';
import { z } from 'zod';

import {
    checkTaxOfficeMessage,
    listTaxOfficeMessages,
    removeTaxOfficeMessage,
    sendTaxOfficeMessage,
    settleTaxOfficeMessage,
    writeTaxOfficeMessage,
} from '../../actions/tax-office-messages.ts';
import { taxOfficeSender } from '../../actions/tax-office-sender.ts';
import { resolveElsterPin } from '../../elster/pin.ts';
import { MAX_FILES, MAX_SUBJECT, MAX_TEXT } from '../../elster/tax-office-message.ts';
import { defineCatalogAction, notOkRejection } from './group.ts';
import { filingKeyInput } from './schemas.ts';

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const messageId = z.string().min(1).describe('The message, by its id from list_tax_office_messages.');

const draftInput = filingKeyInput.extend({
    id: messageId.optional().describe('Change this draft. Everything is written anew, so give all fields again.'),
    type: z
        .enum(TAX_OFFICE_MESSAGE_TYPES)
        .describe(
            'documents = hand in receipts the tax office asked for; message = any other text; extension = more time for a return; objection = object to a notice (Einspruch); objection-supplement and objection-withdrawal = add to it or take it back.',
        ),
    subject: z
        .string()
        .max(MAX_SUBJECT)
        .optional()
        .describe('The subject. Required for message, objection and objection-supplement.'),
    text: z
        .string()
        .max(MAX_TEXT)
        .optional()
        .describe(
            'The text or the reasons, in German. Required unless documents are handed in or an objection is withdrawn.',
        ),
    extendTo: isoDate.optional().describe('extension: the day asked for (YYYY-MM-DD).'),
    byPerson: z
        .boolean()
        .optional()
        .describe('extension: true when a person shall decide instead of the automatic check, which takes longer.'),
    noticeDate: isoDate
        .optional()
        .describe('Objections: the date on the notice (YYYY-MM-DD). Omit it when eventId names the notice.'),
    suspension: z
        .enum(['none', 'full', 'partial'])
        .optional()
        .describe('Objections: ask to suspend payment until it is decided (Aussetzung der Vollziehung, § 361 AO).'),
    supplement: z
        .enum(['reasons', 'widen', 'narrow', 'several'])
        .optional()
        .describe('objection-supplement: what it does to the objection.'),
    objectionTicket: z
        .string()
        .optional()
        .describe(
            'objection-supplement and -withdrawal: the Transferticket of the objection, when it went through ELSTER.',
        ),
    eventId: z.string().min(1).optional().describe('The letter or notice it answers, from list_filing_events.'),
    files: z
        .array(
            z.object({
                documentRef: z.string().min(1).describe('The document, for example "paperless:2777".'),
                name: z
                    .string()
                    .optional()
                    .describe('Its name for the tax office. Default: the title of the document.'),
            }),
        )
        .max(MAX_FILES)
        .optional()
        .describe('The PDFs to attach. A request or an objection belongs in the text, not in a file.'),
});

/** The actions of this module, in the order the catalog registers them. */
export function listTaxOfficeMessageActions() {
    return Object.values(TAX_OFFICE_MESSAGE_ACTIONS);
}

const TAX_OFFICE_MESSAGE_ACTIONS = {
    write_tax_office_message: defineCatalogAction({
        group: 'filing',
        name: 'write_tax_office_message',
        description:
            'Write a draft to the tax office about a return: hand in documents, send a text, ask for more time, or object to a notice. Nothing is sent: the person sends it in the app. The answer says what is still missing (problems) and what to know before sending (notes). Check it with check_tax_office_message.',
        schemaVersion: 1,
        input: draftInput,
        effects: 'local',
        onCopy: 'live',
        requiresCapability: 'electronicFiling',
        run: ({ extendTo, byPerson, noticeDate, suspension, supplement, objectionTicket, ...rest }) =>
            writeTaxOfficeMessage({
                ...rest,
                details: { extendTo, byPerson, noticeDate, suspension, supplement, objectionTicket },
            }),
    }),

    list_tax_office_messages: defineCatalogAction({
        group: 'filing',
        name: 'list_tax_office_messages',
        description:
            'List the messages to the tax office, newest first: the drafts with what is missing, and what was sent with its date and Transferticket. submitting = the transfer broke off and nobody knows yet whether it arrived. Read-only.',
        schemaVersion: 1,
        input: z.object({
            entityId: z.string().optional().describe('Only this workspace entity.'),
            kind: z.string().optional().describe('Only this filing kind.'),
            period: z.string().optional().describe('Only this period label.'),
            status: z.enum(['draft', 'submitting', 'sent']).optional().describe('Only messages in this state.'),
        }),
        effects: 'read',
        network: false,
        run: (input) => listTaxOfficeMessages(input),
    }),

    check_tax_office_message: defineCatalogAction({
        group: 'filing',
        name: 'check_tax_office_message',
        description:
            'Check a draft to the tax office with ERiC on this computer: would ELSTER take it? Nothing is sent and no PIN is needed. Returns { ok, message }.',
        schemaVersion: 1,
        input: z.object({ id: messageId }),
        effects: 'read',
        // The attached documents may lie in Paperless.
        network: true,
        requiresCapability: 'electronicFiling',
        onCopy: 'live',
        run: ({ id }) => checkTaxOfficeMessage(id),
    }),

    remove_tax_office_message: defineCatalogAction({
        group: 'filing',
        name: 'remove_tax_office_message',
        description:
            'Discard a draft to the tax office. A message that was sent is kept as proof. Returns { removed }.',
        schemaVersion: 1,
        input: z.object({ id: messageId }),
        effects: 'local',
        onCopy: 'live',
        destructive: true,
        idempotent: true,
        run: ({ id }) => ({ removed: removeTaxOfficeMessage(id) }),
    }),

    send_tax_office_message: defineCatalogAction({
        group: 'filing',
        name: 'send_tax_office_message',
        description:
            'Send a message to the tax office through ELSTER, as a test (which ELSTER throws away) or live. The PIN is used for this call and never stored. A live send names the fingerprint of the message as it was read.',
        schemaVersion: 1,
        input: z.object({
            id: messageId,
            mode: z
                .enum(['test', 'live'])
                .describe("'test' is thrown away by ELSTER. 'live' reaches the tax office and also needs allowLive."),
            fingerprint: z
                .string()
                .optional()
                .describe(
                    'Live only: the fingerprint list_tax_office_messages shows, so that what was read is what is sent.',
                ),
            allowLive: z.boolean().optional().describe('True to allow the live transmission.'),
            keystorePath: z.string().optional().describe('The certificate file. Omit for the entity’s own.'),
            pin: z
                .string()
                .optional()
                .describe(
                    'The certificate PIN, used for this call only and never stored. A live send always needs it. A test without it uses the one from ELSTER_PIN or the keyring.',
                ),
        }),
        personOnly: true,
        personOnlyReason: 'It writes to the tax office in the name of the person.',
        effects: 'external',
        // From another device the person types the PIN each time, and the main device sends.
        onCopy: 'sealed',
        requiresCapability: 'electronicFiling',
        rejection: notOkRejection,
        run: (input) => sendTaxOfficeMessage({ ...input, pin: pinFor(input) }),
    }),

    settle_tax_office_message: defineCatalogAction({
        group: 'filing',
        name: 'settle_tax_office_message',
        description:
            'Say what became of a message to the tax office whose transfer broke off, after looking in Mein ELSTER. arrived = it counts as sent; otherwise it is a draft again.',
        schemaVersion: 1,
        input: z.object({
            id: messageId,
            arrived: z.boolean().describe('True when Mein ELSTER or the tax office has it.'),
            transferTicket: z.string().optional().describe('The Transferticket, when it is known.'),
        }),
        personOnly: true,
        personOnlyReason: 'Only the person can look in Mein ELSTER, and a wrong answer sends a message twice or never.',
        effects: 'local',
        run: (input) => settleTaxOfficeMessage(input),
    }),
};

function pinFor(input: { id: string; mode: string; pin?: string; keystorePath?: string }): string {
    if (input.pin) return input.pin;
    if (input.mode === 'live') throw new Error('A live transmission needs the certificate PIN with the call (`pin`).');
    const message = listTaxOfficeMessages().find((m) => m.id === input.id);
    const keystore = input.keystorePath ?? (message ? taxOfficeSender(message.entityId).keystorePath : undefined);
    return resolveElsterPin(undefined, keystore ?? '').pin;
}
