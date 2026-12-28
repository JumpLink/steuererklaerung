/**
 * The desktop's `scan/model-files.ts` on a phone: the files the scanner computes with. `npm run sync:scan`
 * puts them into the app's assets, which NativeScript unpacks at the first start.
 */
import type { TextModel } from "../../../packages/scan/src/read-text.ts";
import { readAll } from "./bytes";

declare const com: any;
declare const java: any;

function unpacked(name: string): any {
  const app = com.tns.NativeScriptApplication.getInstance().getFilesDir();
  return new java.io.FileInputStream(new java.io.File(app, `app/assets/scan/${name}`));
}

export const paperWeights = (): Uint8Array => readAll(unpacked("doccornernet_lean.bin"));

// The language data stays packed under a name that says nothing of it: Android's tools unpack a `.gz` on
// their own and drop the ending.
export const textModel = (): TextModel => ({
  wasm: readAll(unpacked("tesseract-core-simd-lstm.wasm")),
  language: readAll(new java.util.zip.GZIPInputStream(unpacked("deu.traineddata.packed"))),
});
