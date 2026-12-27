/** The window of the desktop app in a browser. The server the page came from does the work. */

import './process.ts';
import './no-code-from-text.ts';
import '../../desktop/i18n-init.ts';

import Adw from '@girs/adw-1';

import { limitAbilities } from '../../../core/config/abilities.ts';
import { setAssistantOfferedOverride } from '../../../core/config/assistant-offered.ts';
import { APP_ID } from '../../desktop/constants.ts';
import { useAppState } from '../../desktop/data/app-state.ts';
import { reads } from '../../desktop/read/index.ts';
import { MainWindow } from '../../desktop/window.ts';
import { guard } from '../../desktop/worker/reply.ts';
import { FOR_THE_BROWSER } from './actions.ts';

limitAbilities({ pairing: false, folders: false, scanning: false, credentials: false, actions: FOR_THE_BROWSER });
// Its conversation is a program beside the window, which a page cannot start.
setAssistantOfferedOverride(false);

const [state, workspace] = await Promise.all([reads.appState(), guard(() => reads.workspace())]);
useAppState(state);

const app = new Adw.Application({ applicationId: APP_ID });
app.connect('activate', () => {
    const window = new MainWindow(app, workspace);
    // The page is the screen: at its default size the window would stick out of a phone.
    window.maximize();
    window.present();
});
void app.runAsync([]);
