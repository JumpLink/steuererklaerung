/**
 * The symbols this app names and the stylesheet of the browser's widgets does not carry. On the desktop
 * the icon theme of the system has them all.
 */

import {
    documentSendSymbolic,
    helpAboutSymbolic,
    objectRotateLeftSymbolic,
    objectRotateRightSymbolic,
} from '@gjsify/adwaita-icons/actions';
import { applicationsGamesSymbolic } from '@gjsify/adwaita-icons/categories';
import {
    computerSymbolic,
    driveHarddiskSymbolic,
    networkWiredSymbolic,
    scannerSymbolic,
} from '@gjsify/adwaita-icons/devices';
import {
    accessoriesCalculatorSymbolic,
    emblemImportantSymbolic,
    systemUsersSymbolic,
} from '@gjsify/adwaita-icons/legacy';
import { textXGenericSymbolic, xOfficeCalendarSymbolic } from '@gjsify/adwaita-icons/mimetypes';
import { networkServerSymbolic, networkWorkgroupSymbolic } from '@gjsify/adwaita-icons/places';
import {
    alarmSymbolic,
    changesPreventSymbolic,
    dialogInformationSymbolic,
    dialogPasswordSymbolic,
    dialogQuestionSymbolic,
    folderOpenSymbolic,
    mailAttachmentSymbolic,
} from '@gjsify/adwaita-icons/status';
import { radioSymbolic } from '@gjsify/adwaita-icons/ui';
import { addSymbolicIcons } from '@gjsify/adwaita-web';

export const APP_ICON = 'eu.jumplink.Steuererklaerung';

export function registerAppIcons(): void {
    addSymbolicIcons({
        'accessories-calculator-symbolic': accessoriesCalculatorSymbolic,
        'alarm-symbolic': alarmSymbolic,
        'applications-games-symbolic': applicationsGamesSymbolic,
        'changes-prevent-symbolic': changesPreventSymbolic,
        'computer-symbolic': computerSymbolic,
        'dialog-information-symbolic': dialogInformationSymbolic,
        'dialog-password-symbolic': dialogPasswordSymbolic,
        'dialog-question-symbolic': dialogQuestionSymbolic,
        'document-send-symbolic': documentSendSymbolic,
        'drive-harddisk-symbolic': driveHarddiskSymbolic,
        'emblem-important-symbolic': emblemImportantSymbolic,
        'folder-open-symbolic': folderOpenSymbolic,
        'help-about-symbolic': helpAboutSymbolic,
        'mail-attachment-symbolic': mailAttachmentSymbolic,
        'network-server-symbolic': networkServerSymbolic,
        'network-wired-symbolic': networkWiredSymbolic,
        'network-workgroup-symbolic': networkWorkgroupSymbolic,
        'object-rotate-left-symbolic': objectRotateLeftSymbolic,
        'object-rotate-right-symbolic': objectRotateRightSymbolic,
        'radio-symbolic': radioSymbolic,
        'scanner-symbolic': scannerSymbolic,
        'system-users-symbolic': systemUsersSymbolic,
        'text-x-generic-symbolic': textXGenericSymbolic,
        'x-office-calendar-symbolic': xOfficeCalendarSymbolic,
    });
}
