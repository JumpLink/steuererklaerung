import { preferencesSystemSymbolic } from "@gjsify/adwaita-icons/categories";
import { dialogErrorSymbolic } from "@gjsify/adwaita-icons/status";
import { Adw, Gtk } from "@gjsify/adwaita-nativescript";
import { _, fmt } from "../../../app/src/core/lib/i18n.ts";
import { INBOX_TAG, createPaperlessClient, type Document, type PaperlessCreds } from "../data/paperless.ts";
import { documentDetail } from "../data/document-detail.ts";
import { BelegDetailView } from "./beleg-detail-view.ts";
import { ScanView } from "./scan-view.ts";

/** What the owner decides when the list cannot be shown: Paperless is not set up, or it answered badly. */
export interface BelegEingangHandlers {
  onOpenSettings(): void;
  /** Tell the person something in passing. */
  onNotice(text: string): void;
}

export function documentTitle(doc: Document): string {
  return doc.title?.trim() || doc.original_file_name || `#${doc.id}`;
}

export function documentSubtitle(doc: Document): string {
  return (doc.added ?? doc.created ?? "").slice(0, 10);
}

/**
 * The inbox: Paperless documents tagged "Neu". A dynamic list, so it is built in code (the
 * blueprint is for static forms). One Gtk.Stack holds the four states a request can end in.
 */
export class BelegEingangView extends Gtk.Box {
  private readonly stack = new Gtk.Stack({ vexpand: true });
  private readonly list = new Gtk.ListBox({ selectionMode: "none", styleClasses: "boxed-list" });
  private readonly empty = new Adw.StatusPage({
    iconName: "emblem-ok-symbolic",
    title: _("Inbox is empty"),
    description: fmt(_("No document carries the tag {tag}."), { tag: INBOX_TAG }),
  });
  private readonly failure = new Adw.StatusPage({ iconName: dialogErrorSymbolic, title: _("Could not load the inbox") });
  private readonly setup = new Adw.StatusPage({
    iconName: preferencesSystemSymbolic,
    title: _("Connect Paperless"),
    description: _("Enter the address and API token of your Paperless-ngx."),
  });
  // A real Adw.NavigationView, not a Gtk.Stack page: gjsify routes Android's system Back key to
  // the innermost visible navigation view's pop; a stack page would let Back leave the app.
  private readonly navigation = new Adw.NavigationView({ vexpand: true });
  private readonly detail = new BelegDetailView(() => void this.navigation.pop());
  private readonly detailPage = new Adw.NavigationPage({ title: _("Document"), tag: "detail" });
  private readonly scan = new ScanView({
    onSave: (filename, pdf) => this.upload(filename, pdf),
    onClose: () => void this.navigation.pop(),
  });
  private readonly scanPage = new Adw.NavigationPage({ title: _("Scan receipt"), tag: "scan" });
  private readonly scanButton = new Gtk.Button({
    label: _("Scan receipt"),
    halign: "center",
    marginTop: 12,
    marginBottom: 12,
    styleClasses: "suggested-action pill",
    visible: false,
  });
  private generation = 0;
  private documents: Document[] = [];
  private client: ReturnType<typeof createPaperlessClient> | null = null;
  private nextPage: number | null = null;
  private loadingMore = false;

  constructor(private readonly handlers: BelegEingangHandlers) {
    super({ orientation: "vertical" });
    const scroll = new Gtk.ScrolledWindow({ vexpand: true, hscrollbarPolicy: "never" });
    const holder = new Gtk.Box({ orientation: "vertical", marginTop: 12, marginBottom: 12, marginStart: 12, marginEnd: 12 });
    holder.append(this.list);
    scroll.child = holder;

    const settingsButton = (label: string) => {
      const button = new Gtk.Button({ label, halign: "center", styleClasses: "suggested-action pill" });
      button.connect("clicked", () => this.handlers.onOpenSettings());
      return button;
    };
    this.setup.child = settingsButton(_("Open settings"));
    this.failure.child = settingsButton(_("Check settings"));

    const loading = new Adw.Spinner({ halign: "center", valign: "center", widthRequest: 48, heightRequest: 48 });
    this.stack.add_named(loading, "loading");
    this.stack.add_named(scroll, "list");
    this.stack.add_named(this.empty, "empty");
    this.stack.add_named(this.failure, "error");
    this.stack.add_named(this.setup, "setup");
    const listPage = new Adw.NavigationPage({ title: _("Document inbox"), tag: "list" });
    const inbox = new Gtk.Box({ orientation: "vertical" });
    inbox.append(this.stack);
    inbox.append(this.scanButton);
    this.scanButton.connect("clicked", () => this.openScan());
    listPage.set_child(inbox);
    this.scanPage.set_child(this.scan);
    this.detailPage.set_child(this.detail);
    this.navigation.add(listPage);
    this.append(this.navigation);
  }

  /** Fetches page one of the inbox (more pages follow on demand); a newer call wins over a slower older one. */
  async reload(creds: PaperlessCreds | null): Promise<void> {
    const mine = ++this.generation;
    this.client = creds && createPaperlessClient(creds);
    this.scanButton.visible = this.client !== null;
    if (!this.client) {
      this.stack.set_visible_child_name("setup");
      return;
    }
    this.stack.set_visible_child_name("loading");
    try {
      const page = await this.client.listInbox();
      if (mine !== this.generation) return;
      this.documents = page.results;
      this.nextPage = page.next ? 2 : null;
      this.show();
    } catch (error) {
      if (mine !== this.generation) return;
      this.failure.description = error instanceof Error ? error.message : String(error);
      this.stack.set_visible_child_name("error");
    }
  }

  private show(): void {
    this.list.remove_all();
    for (const doc of this.documents) {
      const row = new Adw.ActionRow({ title: documentTitle(doc), subtitle: documentSubtitle(doc), activatable: true });
      row.connect("activated", () => void this.open(doc));
      this.list.append(row);
    }
    if (this.nextPage !== null) {
      const row = new Adw.ButtonRow({ title: this.loadingMore ? _("Loading…") : _("Load more"), sensitive: !this.loadingMore });
      row.connect("activated", () => void this.loadMore());
      this.list.append(row);
    }
    this.stack.set_visible_child_name(this.documents.length ? "list" : "empty");
  }

  private async open(doc: Document): Promise<void> {
    const client = this.client;
    if (!client) return;
    try {
      const [tags, correspondents] = await Promise.all([client.tagNames(), client.correspondentNames()]);
      this.detail.show(documentDetail(doc, tags, correspondents));
    } catch {
      // Names are a nicety: show the document with raw ids rather than not at all.
      this.detail.show(documentDetail(doc, new Map(), new Map()));
    }
    this.navigation.push(this.detailPage);
  }

  private openScan(): void {
    this.scan.open();
    this.navigation.push(this.scanPage);
  }

  /** Paperless reads the file on its own time, so it is not in the list yet when this returns. */
  private async upload(filename: string, pdf: Uint8Array): Promise<void> {
    if (!this.client) throw new Error(_("Paperless is not connected."));
    await this.client.uploadDocument(filename, pdf, { title: filename.replace(/\.pdf$/, "") });
    this.handlers.onNotice(_("Sent to Paperless. It appears here once Paperless has read it."));
  }

  private async loadMore(): Promise<void> {
    const client = this.client;
    const page = this.nextPage;
    if (!client || page === null || this.loadingMore) return;
    const mine = this.generation;
    this.loadingMore = true;
    this.show();
    try {
      const result = await client.listInbox(page);
      if (mine !== this.generation) return;
      this.documents = [...this.documents, ...result.results];
      this.nextPage = result.next ? page + 1 : null;
    } catch (error) {
      if (mine !== this.generation) return;
      this.failure.description = error instanceof Error ? error.message : String(error);
      this.stack.set_visible_child_name("error");
      return;
    } finally {
      this.loadingMore = false;
    }
    this.show();
  }
}
