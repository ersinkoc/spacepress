import { handbookSections } from "../../data/handbook-sections";
import { HandbookContents } from "../../components/HandbookContents";
import { PageActions } from "../../components/PageActions";
import { Part1Foundation } from "../../components/guide/Part1Foundation";
import { Part2ServerAndUI } from "../../components/guide/Part2ServerAndUI";
import { Part3Ecosystem } from "../../components/guide/Part3Ecosystem";

export const prerender = true;

export const metadata = {
  title: "Handbook",
  description: "See how SpacePress turns TypeScript into WordPress plugins. Explore an editorial app, edit schemas in the browser, and inspect the PHP and SQL that the compiler generates.",
};

export default function HandbookPage() {
  return (
    <>
      <section className="sp-page-banner">
        <div className="sp-container">
          <div className="sp-article-head">
            <h1>The SpacePress Handbook</h1>
            <PageActions mdPath="/md/handbook.md" title="The SpacePress Handbook" />
          </div>
          <p>
            Follow a magazine article from Markdown to WordPress. Edit the examples to see how a reader’s click updates a SQL table.
          </p>
        </div>
      </section>

      <div className="sp-container">
        <div className="sp-guide-layout">
          <HandbookContents sections={handbookSections} />

          <article className="sp-guide-article">
            <Part1Foundation />
            <Part2ServerAndUI />
            <Part3Ecosystem />
          </article>
        </div>
      </div>
    </>
  );
}
