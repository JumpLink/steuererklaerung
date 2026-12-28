/** Get photos: from the camera app of the phone, or ones that are already there. Needs no permission. */
import { Application } from '@nativescript/core';
import { newFile } from './files.ts';

declare const android: any;
declare const androidx: any;
declare const java: any;

/** Start another app and wait for what it brings back; null when the person came back without it. */
function ask(intent: any): Promise<any | null> {
    const { android: app } = Application;
    const activity = app.foregroundActivity ?? app.startActivity;
    const request = 40_000 + Math.floor(Math.random() * 10_000);
    return new Promise((resolve, reject) => {
        const answered = (event: any): void => {
            if (event.requestCode !== request) return;
            app.off('activityResult', answered);
            resolve(event.resultCode === android.app.Activity.RESULT_OK ? (event.intent ?? intent) : null);
        };
        app.on('activityResult', answered);
        try {
            activity.startActivityForResult(intent, request);
        } catch (error) {
            app.off('activityResult', answered);
            reject(error);
        }
    });
}

export async function takePhoto(): Promise<string[]> {
    const { Intent } = android.content;
    const context = Application.android.context as any;
    const file = newFile('camera', 'jpg');
    const uri = androidx.core.content.FileProvider.getUriForFile(context, `${context.getPackageName()}.provider`, file);
    const intent = new Intent(android.provider.MediaStore.ACTION_IMAGE_CAPTURE);
    intent.putExtra(android.provider.MediaStore.EXTRA_OUTPUT, uri);
    intent.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
    return (await ask(intent)) && file.length() > 0 ? [file.getAbsolutePath()] : [];
}

/** Copied, because the permission to read a chosen photo ends with this visit. */
function copied(uri: any): string {
    const input = (Application.android.context as any).getContentResolver().openInputStream(uri);
    const file = newFile('chosen', 'jpg');
    const output = new java.io.FileOutputStream(file);
    try {
        const block = (Array as any).create('byte', 1 << 16);
        for (let size = input.read(block); size > 0; size = input.read(block)) output.write(block, 0, size);
    } finally {
        input.close();
        output.close();
    }
    return file.getAbsolutePath();
}

export async function choosePhotos(): Promise<string[]> {
    const { Intent } = android.content;
    const intent = new Intent(Intent.ACTION_GET_CONTENT);
    intent.setType('image/*');
    intent.addCategory(Intent.CATEGORY_OPENABLE);
    intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
    const answer = await ask(intent);
    if (!answer) return [];
    const several = answer.getClipData();
    const uris = several
        ? Array.from({ length: several.getItemCount() }, (_item, i) => several.getItemAt(i).getUri())
        : [answer.getData()];
    return uris.filter(Boolean).map(copied);
}
