/**
 * The desktop's `scan/camera.ts` on a phone. The camera app of the phone takes the photo: it knows the
 * lens, the light and the focus, and this app needs no permission for the camera.
 */
import { Application } from "@nativescript/core";

import type { CameraApp } from "../../../app/src/frontends/desktop/scan/camera.ts";
import { readAll } from "./bytes";
import { decode } from "./pictures";

declare const android: any;
declare const androidx: any;
declare const com: any;
declare const java: any;

const context = (): any => com.tns.NativeScriptApplication.getInstance();

export const hasCamera = (): boolean =>
  context().getPackageManager().hasSystemFeature(android.content.pm.PackageManager.FEATURE_CAMERA_ANY);

/** Start another app and wait until the person comes back. False when they gave up there. */
function visit(intent: any): Promise<boolean> {
  const { android: app } = Application;
  const activity = app.foregroundActivity ?? app.startActivity;
  const request = 40_000 + Math.floor(Math.random() * 10_000);
  return new Promise((resolve, reject) => {
    const answered = (event: any): void => {
      if (event.requestCode !== request) return;
      app.off("activityResult", answered);
      resolve(event.resultCode === android.app.Activity.RESULT_OK);
    };
    app.on("activityResult", answered);
    try {
      activity.startActivityForResult(intent, request);
    } catch (error) {
      app.off("activityResult", answered);
      reject(error);
    }
  });
}

/** Where the camera app puts its photo. `shared_paths.xml` opens this folder to it, and nothing else of the cache. */
export function photoFile(): any {
  const folder = new java.io.File(context().getCacheDir(), "scan");
  folder.mkdirs();
  return java.io.File.createTempFile("camera", ".jpg", folder);
}

export function photoRequest(file: any): any {
  const { Intent } = android.content;
  const { MediaStore } = android.provider;
  const authority = `${context().getPackageName()}.provider`;
  const intent = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
  intent.putExtra(MediaStore.EXTRA_OUTPUT, androidx.core.content.FileProvider.getUriForFile(context(), authority, file));
  intent.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
  return intent;
}

async function takePhoto(): Promise<Uint8Array | null> {
  const file = photoFile();
  try {
    return (await visit(photoRequest(file))) && file.length() > 0 ? readAll(new java.io.FileInputStream(file)) : null;
  } finally {
    file.delete();
  }
}

export const cameraApp: CameraApp = {
  takePhoto,
  async takePixels(longest) {
    const photo = await takePhoto();
    return photo && decode(photo, longest);
  },
};
