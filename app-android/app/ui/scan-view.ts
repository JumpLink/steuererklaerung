import { objectRotateRightSymbolic } from "@gjsify/adwaita-icons/actions";
import { Adw, Gtk } from "@gjsify/adwaita-nativescript";
import { GridLayout, Image } from "@nativescript/core";
import { _, fmt } from "../../../app/src/core/lib/i18n.ts";
import { LOOKS, type Look } from "../../../packages/scan/src/clean.ts";
import { isWhole, WHOLE, type Corners } from "../../../packages/scan/src/corners.ts";
import type { PageEdit } from "../../../packages/scan/src/page.ts";
import { turnedBy } from "../../../packages/scan/src/pixels.ts";
import { timestamp } from "../data/scan-name.ts";
import { emptyScanFolder, readFile } from "../scan/files.ts";
import { choosePhotos, takePhoto } from "../scan/photos.ts";
import type { Picture } from "../scan/protocol.ts";
import { ScanWorker } from "../scan/scan-worker.ts";
import { CornerEditor } from "./corner-editor.ts";

const LOOK_LABELS: Record<Look, string> = {
  colour: "Colour",
  grey: "Greyscale",
  "black-white": "Black and white",
  photo: "As photographed",
};

interface Page {
  id: string;
  photo: Picture;
  found: Corners | null;
  edit: PageEdit;
}

export interface ScanHandlers {
  /** Store the finished PDF. A failure keeps the pages open. */
  onSave(filename: string, pdf: Uint8Array): Promise<void>;
  /** The scan is over, saved or given up. */
  onClose(): void;
}

/**
 * Scan a receipt on the phone: photos in, one PDF out. Every photo is cropped, straightened and cleaned
 * on its own first; the corners, the rotation and the look can be corrected. The desktop's
 * `BelegScanDialog` with the parts a phone has.
 */
export class ScanView extends Gtk.Box {
  private readonly stack = new Gtk.Stack({ vexpand: true });
  private readonly busyLabel = new Gtk.Label({ halign: "center", styleClasses: "dim-label" });
  private readonly problem = new Adw.Banner({ revealed: false });
  private readonly views = new GridLayout();
  private readonly result = new Image();
  private readonly editor = new CornerEditor();
  private readonly cornersToggle = new Gtk.ToggleButton({ label: _("Corners"), tooltipText: _("Change the crop") });
  private readonly crop = new Gtk.Box({ orientation: "horizontal", spacing: 6, halign: "center", visible: false });
  private readonly look: Gtk.DropDown;
  private readonly strip = new Gtk.Box({ orientation: "horizontal", spacing: 6, halign: "center" });
  private worker: ScanWorker | null = null;
  private pages: Page[] = [];
  private current: Page | null = null;
  private count = 0;
  /** Counts the previews asked for, so that a late one does not replace a newer one. */
  private asked = 0;
  /** True while the controls are set from the page, which must not count as a change of it. */
  private filling = false;

  constructor(private readonly handlers: ScanHandlers) {
    super({ orientation: "vertical" });
    this.look = new Gtk.DropDown({ model: new Gtk.StringList({ strings: LOOKS.map((look) => _(LOOK_LABELS[look])) }) });
    this.append(this.problem);
    this.stack.add_named(this.startPage(), "start");
    this.stack.add_named(this.busyPage(), "busy");
    this.stack.add_named(this.editPage(), "edit");
    this.append(this.stack);
    this.connectControls();
  }

  /** Go on with the pages that are still open, else begin with an empty scan. */
  open(): void {
    if (this.pages.length > 0) return;
    this.close();
    this.worker = new ScanWorker();
    this.show(null);
  }

  /** End the worker and forget the pictures. */
  private close(): void {
    this.worker?.close();
    this.worker = null;
    this.pages = [];
    this.current = null;
    emptyScanFolder();
  }

  // ── What it is made of ────────────────────────────────────────────────────────────────────────

  private startPage(): Adw.StatusPage {
    const page = new Adw.StatusPage({
      iconName: "camera-photo-symbolic",
      title: _("Scan receipt"),
      description: _("The app finds the paper in the photo, straightens it and evens out shadows on this device."),
    });
    const ways = new Gtk.Box({ orientation: "vertical", spacing: 12, halign: "center" });
    ways.append(button(_("Take photo"), () => this.add(takePhoto), "suggested-action pill"));
    ways.append(button(_("Choose photos"), () => this.add(choosePhotos), "pill"));
    ways.append(button(_("Back"), () => this.leave(), "flat"));
    page.child = ways;
    return page;
  }

  private busyPage(): Gtk.Box {
    const page = new Gtk.Box({ orientation: "vertical", spacing: 12, halign: "center", valign: "center" });
    page.append(new Adw.Spinner({ halign: "center", widthRequest: 48, heightRequest: 48 }));
    page.append(this.busyLabel);
    return page;
  }

  private editPage(): Gtk.Box {
    const page = new Gtk.Box({ orientation: "vertical", spacing: 12, marginTop: 12, marginBottom: 12, marginStart: 12, marginEnd: 12 });
    this.result.stretch = "aspectFit";
    this.views.addChild(this.result);
    this.views.addChild(this.editor);
    const pictures = new Gtk.Box({ orientation: "vertical", vexpand: true });
    Object.assign(this.views, { vexpand: true });
    pictures.append(this.views);
    page.append(pictures);

    this.crop.append(button(_("Automatic"), () => this.setCorners(this.current?.found ?? WHOLE)));
    this.crop.append(button(_("Whole photo"), () => this.setCorners(WHOLE)));
    page.append(this.crop);

    const tools = new Gtk.Box({ orientation: "horizontal", spacing: 6, halign: "center" });
    tools.append(this.cornersToggle);
    tools.append(iconButton(objectRotateRightSymbolic, _("Rotate right"), () => this.turn()));
    tools.append(this.look);
    tools.append(iconButton("user-trash-symbolic", _("Remove page"), () => this.removePage()));
    page.append(tools);

    page.append(this.strip);
    const end = new Gtk.Box({ orientation: "horizontal", spacing: 12, halign: "center" });
    end.append(button(_("Discard"), () => this.discard(), "flat"));
    end.append(button(_("Save"), () => void this.finish(), "suggested-action pill"));
    page.append(end);
    return page;
  }

  private connectControls(): void {
    this.cornersToggle.connect("toggled", () => this.showView());
    this.look.connect("notify::selected", () => {
      if (this.filling || !this.current) return;
      this.current.edit.look = LOOKS[this.look.selected];
      void this.refresh();
    });
    this.editor.onChanged = (corners) => {
      if (!this.current) return;
      this.current.edit.corners = corners;
      this.problem.revealed = false;
    };
  }

  // ── Pages ─────────────────────────────────────────────────────────────────────────────────────

  /** Add photos as pages. One that cannot be read does not stop the others. */
  private async add(source: () => Promise<string[]>): Promise<void> {
    const failed = new Set<string>();
    let added: Page | null = null;
    try {
      for (const path of await source()) {
        this.busy(_("Looking for the paper …"));
        try {
          const page = await this.openPhoto(path);
          added ??= page;
        } catch (error) {
          failed.add(textOf(error));
        }
      }
    } catch (error) {
      failed.add(textOf(error));
    }
    if (!this.worker) return;
    this.show(added ?? this.current);
    if (failed.size > 0) this.report([...failed].join("\n"));
  }

  private async openPhoto(path: string): Promise<Page> {
    const id = `page-${++this.count}`;
    const { photo, corners } = await this.ask().open(id, path);
    const look = this.pages.at(-1)?.edit.look ?? "colour";
    const page: Page = { id, photo, found: corners, edit: { corners: corners ?? WHOLE, turn: 0, look } };
    this.pages.push(page);
    return page;
  }

  private ask(): ScanWorker {
    if (!this.worker) throw new Error(_("The background task was closed."));
    return this.worker;
  }

  private removePage(): void {
    const at = this.pages.findIndex((page) => page === this.current);
    this.pages.splice(at, 1);
    this.show(this.pages[at] ?? this.pages.at(-1) ?? null);
  }

  private turn(): void {
    if (!this.current) return;
    this.current.edit.turn = turnedBy(this.current.edit.turn, 1);
    this.cornersToggle.active = false;
    void this.refresh();
  }

  private setCorners(corners: Corners): void {
    if (!this.current) return;
    this.current.edit.corners = corners;
    this.problem.revealed = false;
    this.editor.setCorners(corners);
  }

  private async finish(): Promise<void> {
    this.busy(_("Saving …"));
    try {
      const path = await this.ask().finish(this.pages.map(({ id, edit }) => ({ id, edit })));
      await this.handlers.onSave(`${fmt(_("Scan {date}"), { date: timestamp(new Date()) })}.pdf`, readFile(path));
      this.leave();
    } catch (error) {
      if (!this.worker) return;
      this.show(this.current);
      this.report(textOf(error));
    }
  }

  private discard(): void {
    const dialog = new Adw.AlertDialog(_("Discard this scan?"), _("The pages have not been saved yet."));
    dialog.add_response("cancel", _("Cancel"));
    dialog.add_response("discard", _("Discard"), { appearance: "destructive" });
    dialog.connect("response", (_dialog, response) => {
      if (response === "discard") this.leave();
    });
    dialog.present(this);
  }

  private leave(): void {
    this.close();
    this.handlers.onClose();
  }

  // ── What is shown ─────────────────────────────────────────────────────────────────────────────

  private busy(text: string): void {
    this.busyLabel.label = text;
    this.stack.set_visible_child_name("busy");
  }

  private report(text: string): void {
    this.problem.title = text;
    this.problem.revealed = true;
  }

  private show(page: Page | null): void {
    this.current = page;
    this.problem.revealed = false;
    this.stack.set_visible_child_name(page ? "edit" : "start");
    if (!page) return;
    this.filling = true;
    this.look.selected = LOOKS.indexOf(page.edit.look);
    this.filling = false;
    this.editor.show(page.photo, page.edit.corners);
    this.fillStrip();
    const undecided = page.found === null && isWhole(page.edit.corners);
    this.cornersToggle.active = undecided;
    this.showView();
    if (undecided) this.report(_("No paper was found. Drag the corners into place."));
  }

  /** The page as it will be saved, or the photo with the corners. */
  private showView(): void {
    const corners = this.cornersToggle.active;
    this.editor.visibility = corners ? "visible" : "hidden";
    this.result.visibility = corners ? "hidden" : "visible";
    this.crop.visible = corners;
    if (!corners) void this.refresh();
  }

  private async refresh(): Promise<void> {
    const page = this.current;
    if (!page) return;
    const asked = ++this.asked;
    try {
      const { path } = await this.ask().preview(page.id, page.edit);
      if (asked === this.asked) this.result.src = path;
    } catch (error) {
      if (asked === this.asked && this.worker) this.report(textOf(error));
    }
  }

  private fillStrip(): void {
    this.strip.removeChildren();
    this.pages.forEach((page, i) => {
      const label = fmt(_("Page {number}"), { number: i + 1 });
      this.strip.append(button(String(i + 1), () => this.show(page), page === this.current ? "suggested-action" : "", label));
    });
    this.strip.append(iconButton("camera-photo-symbolic", _("Take photo"), () => void this.add(takePhoto)));
    this.strip.append(iconButton("list-add-symbolic", _("Choose photos"), () => void this.add(choosePhotos)));
  }
}

function button(label: string, run: () => unknown, styleClasses = "", tooltipText = label): Gtk.Button {
  const made = new Gtk.Button({ label, tooltipText, halign: "center", styleClasses });
  made.connect("clicked", () => void run());
  return made;
}

/** `iconName` is a name or the drawing itself: the app carries only a few icons by name. */
function iconButton(iconName: string, tooltipText: string, run: () => void): Gtk.Button {
  const made = new Gtk.Button({ iconName, tooltipText });
  made.connect("clicked", run);
  return made;
}

const textOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));
