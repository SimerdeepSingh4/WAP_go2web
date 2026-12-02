import "./recipient-number-highlight.css";

export { recipientMarkMap } from "../../lib/recipientInputAudit";

const HIGHLIGHTS = {
  1: { label: "Manual input", description: "This number was typed by hand." },
  2: { label: "Edited input", description: "This number was edited by hand. The marker is retained if the edited number is pasted again." },
  3: { label: "Pasted", description: "This number was pasted from the clipboard." },
  4: { label: "Imported", description: "This number was imported from a file." },
};

export default function RecipientNumberHighlight({ mark }) {
  const highlight = HIGHLIGHTS[mark];
  if (!highlight) return null;
  return <span className="recipient-number-marker" data-input-risk={mark <= 2 ? mark : undefined} title={highlight.description}>{highlight.label}</span>;
}
