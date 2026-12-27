/** The assistant's pane on a phone: its agents are programs, and Android starts none for an app. */
export class BhLotsmanPanel {
  constructor() {
    throw new Error("There are no agents on a phone.");
  }
}

export function openLotsmanPanel(): BhLotsmanPanel | null {
  return null;
}
