import Modal from "../ui/Modal.jsx";

const MOD = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl";

const GROUPS = [
  {
    title: "Anywhere in a room",
    items: [
      [`${MOD} K`, "Search messages"],
      ["Esc", "Close panel / cancel reply or edit"],
      ["?", "Show keyboard shortcuts"],
      [`${MOD} /`, "Focus the message box"],
    ],
  },
  {
    title: "Message box",
    items: [
      ["Enter", "Send"],
      ["Shift Enter", "New line"],
      ["↑", "Edit your last message (when empty)"],
    ],
  },
  {
    title: "Focused message (Tab to it)",
    items: [
      ["R", "Reply"],
      ["E", "Edit (your messages)"],
      ["C", "Copy text"],
      ["Delete", "Delete (your messages)"],
      ["Shift F10", "More actions"],
    ],
  },
];

export default function ShortcutsDialog({ open, onClose }) {
  return (
    <Modal open={open} onClose={onClose} title="Keyboard shortcuts" size="md">
      <div className="space-y-5">
        {GROUPS.map((g) => (
          <section key={g.title}>
            <h3 className="mb-2 text-xs font-medium tracking-wide text-subtle uppercase">{g.title}</h3>
            <dl className="divide-y divide-line rounded-xl border border-line">
              {g.items.map(([keys, label]) => (
                <div key={label} className="flex items-center justify-between gap-4 px-3 py-2 text-sm">
                  <dt className="text-muted">{label}</dt>
                  <dd className="flex gap-1">
                    {keys.split(" ").map((k) => (
                      <kbd key={k} className="rounded-md border border-line-strong bg-surface-2 px-1.5 py-0.5 text-xs text-fg">
                        {k}
                      </kbd>
                    ))}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
    </Modal>
  );
}
