/** A browser has no keyring: the PIN is typed each time and stored nowhere. */

import { _ } from '../i18n.ts';

export const keyringAvailable = () => false;
export const keyringNote = () => _('No keyring was found.');
export const storeElsterPin = () => false;
export const lookupElsterPin = () => null;
export const clearElsterPin = () => false;
