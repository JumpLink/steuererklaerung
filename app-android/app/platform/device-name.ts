/**
 * What the other devices call this phone: the name the person gave it, or else its model. The host name,
 * which a desktop shows, is `localhost` on every phone.
 */
import { Utils } from "@nativescript/core";

const { Global } = android.provider.Settings;

function phoneName(): string {
  const resolver = (
    Utils.android.getApplicationContext() as android.content.Context
  ).getContentResolver();
  return Global.getString(resolver, "device_name") || android.os.Build.MODEL;
}

process.env.STEUER_DEVICE_NAME ||= phoneName();
