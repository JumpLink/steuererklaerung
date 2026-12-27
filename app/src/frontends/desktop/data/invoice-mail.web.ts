/** Mail goes out from the computer that has the password. */

export type { InvoiceMail } from './invoice-mail.ts';

export const mailPasswordStored = () => false;
export const mailInvoice = (): never => {
    throw new Error('A browser sends no mail.');
};
