import { Link } from "spacepress/app";
import { Cmd, Sandbox } from "../../components/Code";
import { PageActions } from "../../components/PageActions";
import { quickStart } from "../../data/quick-start";
import { scaffoldCommand, starterMutation } from "../../data/scaffold";

export const prerender = true;

export const metadata = {
  title: quickStart.title,
  description: quickStart.description,
};

export default function QuickStartPage() {
  return (
    <>
      <section className="sp-page-banner">
        <div className="sp-container-narrow">
          <div className="sp-article-head">
            <h1>{quickStart.title}</h1>
            <PageActions mdPath="/md/quick-start.md" title={quickStart.mdTitle} />
          </div>
          <p>{quickStart.lead} You need <Link href="/docs/getting-started/installation">Node.js 22 or later and npm</Link>.</p>
        </div>
      </section>
      <div className="sp-container-narrow sp-steps">
        <section className="sp-step">
          <div className="sp-step-head">
            <span className="sp-step-num">1</span>
            <h2>{quickStart.step1Title}</h2>
          </div>
          <Cmd command={[scaffoldCommand, ...quickStart.devCommands].join("\n")} />
          <p>Stay online for the first run while WordPress Studio sets up PHP and WordPress. Open the <strong>Website</strong> URL in your terminal, enter your name and select <strong>Say hello</strong>.</p>
        </section>
        <section className="sp-step">
          <div className="sp-step-head">
            <span className="sp-step-num">2</span>
            <h2>{quickStart.step2Title}</h2>
          </div>
          <p>The form in <code>sp/app/page.tsx</code> calls <code>greet</code> on the server. Choose <strong>Edit &amp; run</strong> below and replace <code>Hello</code> with <code>Welcome</code> to see the generated PHP change.</p>
          <Sandbox title="Greeting" defaultTab="functions.php" presets={[
            { label: "Greeting", file: "sp/server.ts", code: starterMutation },
          ]} />
          <p>Make the same edit in your local <code>sp/server.ts</code>. Save, wait for the rebuild and submit the form again.</p>
        </section>
        <section className="sp-step">
          <div className="sp-step-head">
            <span className="sp-step-num">3</span>
            <h2>{quickStart.step3Title}</h2>
          </div>
          <p>In another terminal, run the built-in linter and type checker from <code>my-app</code>.</p>
          <Cmd command={quickStart.checkCommand} />
          <p>Next, <Link href="/handbook#data-modeling">add a table</Link> or <Link href="/docs/integrations/markdown-sync">sync your notes with WordPress</Link>. Run <code>{quickStart.stopCommand}</code> when you finish.</p>
        </section>
      </div>
    </>
  );
}
