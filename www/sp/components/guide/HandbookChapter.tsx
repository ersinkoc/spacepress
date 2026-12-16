import type { ReactNode } from "spacepress/app";
import { handbookSections } from "../../data/handbook-sections";
import { HeadingAnchor } from "../HeadingAnchor";

export function HandbookChapter({ id, children }: { id: string; children: ReactNode }) {
  const section = handbookSections.find((item) => item.id === id);
  const num = section ? section.num : "";
  const title = section ? section.title : id;
  return (
    <section id={id} className="sp-guide-section">
      <span className="sp-guide-num">{num}</span>
      <h2>{title}<HeadingAnchor id={id} label={title} /></h2>
      {children}
    </section>
  );
}
