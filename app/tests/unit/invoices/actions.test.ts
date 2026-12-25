import { describe, it, expect, beforeEach, afterEach } from '@gjsify/unit';
import { writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getInvoiceCapabilities, getOutgoingInvoiceXml } from '../../../src/core/actions/outgoing-invoices.ts';

export default async () => {
    await describe('invoice actions (capability gating)', async () => {
        let tmpDir = '';
        let path = '';
        beforeEach(() => {
            tmpDir = mkdtempSync(join(tmpdir(), 'invoice-actions-test-'));
            path = join(tmpDir, 'steuererklaerung.json');
            writeFileSync(
                path,
                JSON.stringify({
                    version: 1,
                    entities: [
                        {
                            id: 'q',
                            name: 'Qonto Co',
                            kind: 'einzelunternehmen',
                            accounts: ['qonto:demo*'],
                            invoicing: { type: 'qonto' },
                        },
                        {
                            id: 's',
                            name: 'Self Co',
                            kind: 'einzelunternehmen',
                            accounts: [],
                            invoicing: { type: 'self', self: { numberPrefix: 'RE-' } },
                        },
                    ],
                }),
            );
        });
        afterEach(() => rmSync(tmpDir, { recursive: true, force: true }));

        await it('reports the back-end + capabilities per entity', async () => {
            const q = getInvoiceCapabilities('q', path);
            expect(q.providerType).toBe('qonto');
            expect(q.capabilities.finalize).toBe(true);
            expect(q.capabilities.createDraft).toBe(true);
            expect(q.capabilities.createForm).toBe(false); // the form knows contacts, not Qonto's clients

            const s = getInvoiceCapabilities('s', path);
            expect(s.providerType).toBe('self');
            expect(s.capabilities.finalize).toBe(true);
            expect(s.capabilities.cancelStorno).toBe(true);
        });

        await it('refuses what the back-end cannot do with its reason', async () => {
            let message = '';
            try {
                await getOutgoingInvoiceXml('q', 'x', path);
            } catch (e) {
                message = e instanceof Error ? e.message : String(e);
            }
            expect(message).toBe(
                `Qonto does not support this: the XRechnung export. ${getInvoiceCapabilities('q', path).capabilities.notes.xml}`,
            );
        });
    });
};
