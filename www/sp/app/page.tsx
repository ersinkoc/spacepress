import { Link } from "spacepress/app";
import { AgentPrompt } from "../components/AgentPrompt";
import { CopyButton } from "../components/CopyButton";
import { HomeExamples, HomeHighlights } from "../components/HomeExamples";
import { HomeFeatures } from "../components/HomeFeatures";
import { scaffoldCommand } from "../data/scaffold";
import peaks from "../art/peaks.png";
import smallPeaks from "../art/peaks-small.png";
import valley from "../art/valley.png";
import smallValley from "../art/valley-small.png";
import stars from "../art/stars.png";
import saturn from "../art/saturn.png";
import moon from "../art/moon.png";
import wapuu from "../art/spacepress-wapuu.webp";
import "./home.css";

export const prerender = true;

export const metadata = {
  title: "Full-stack TypeScript & React framework that compiles to WordPress",
  description: "Full-stack TypeScript & React framework that compiles to WordPress. Runs everywhere PHP runs with no server-side JavaScript.",
};

const commands = scaffoldCommand + "\ncd my-app\nnpx spacepress check\nnpm run dev";

export default function HomePage() {
  return (
    <div className="home">
      <section id="prompt" className="launchpad" aria-labelledby="launch-title">
        <div className="home-wrap">
          <h1 id="launch-title">Full-stack TypeScript &amp; React framework that compiles to WordPress.</h1>
          <p className="launch-intro">Runs everywhere PHP runs with no server-side JavaScript.</p>
          <HomeHighlights />
          <AgentPrompt />
        </div>
        <div className="launch-sky" aria-hidden="true">
          <img className="sky-stars" src={stars} alt="" decoding="async" />
          <img className="sky-saturn" src={saturn} alt="" decoding="async" />
          <img className="sky-moon" src={moon} alt="" decoding="async" />
          <picture>
            <source media="(max-width: 700px)" srcSet={smallPeaks} />
            <img className="sky-peaks" src={peaks} alt="" decoding="async" />
          </picture>
          <picture>
            <source media="(max-width: 700px)" srcSet={smallValley} />
            <img className="sky-valley" src={valley} alt="" decoding="async" />
          </picture>
        </div>
      </section>

      <HomeExamples />

      <HomeFeatures />

      <section className="reactions" aria-labelledby="reactions-title">
        <div className="home-wrap">
          <h2 id="reactions-title">Early reactions</h2>
          <div className="reactions-grid">
            <figure>
              <blockquote>“This is wildddddd”</blockquote>
              <figcaption>
                <img src="https://1.gravatar.com/avatar/1dbea249f39ebe090ce44bf103c993dd29d56dda5b94f70525222d7a728cc7bb?s=160" alt="" width={48} height={48} loading="lazy" decoding="async" />
                <div>
                  <a href="https://gravatar.com/srubenstein">Seth Rubenstein</a>
                  <a href="https://x.com/SethRubenstein">@SethRubenstein</a>
                  <span>Head of Engineering, Pew Research Center</span>
                </div>
              </figcaption>
            </figure>
            <figure>
              <blockquote>“duuuude no fucking way [..] This is so exciting. [..] it's going to be a literally absurd”</blockquote>
              <figcaption>
                <img src="https://1.gravatar.com/avatar/629816b02cf290becaead8afbfb01622c182c0059ce2497ffe33685757d715f6?s=160" alt="" width={48} height={48} loading="lazy" decoding="async" />
                <div>
                  <a href="https://gravatar.com/jameswlepage576d19b1f7">James LePage</a>
                  <a href="https://x.com/jameswlepage">@jameswlepage</a>
                  <span>Co-founder, Parisi Labs · ex-Head of AI, Automattic</span>
                </div>
              </figcaption>
            </figure>
          </div>
        </div>
      </section>

      <section className="home-studio" id="cli" aria-labelledby="studio-title">
        <div className="home-wrap home-studio-grid">
          <div className="home-studio-copy">
            <h2 id="studio-title">Run WordPress locally.</h2>
            <p>
              Start with Node.js 22 or later and npm.{" "}
              <a href="https://wordpress.studio/" target="_blank" rel="noopener noreferrer">WordPress Studio</a>{" "}
              sets up PHP, WordPress and SQLite on the first run.
            </p>
            <figure className="cli-terminal">
              <figcaption>Terminal <span>Local setup</span></figcaption>
              <CopyButton text={commands} label="Copy" description="Copy Terminal" variant="code" />
              <pre>{commands.split("\n").map((command) => (
                <span key={command}><b>$ </b>{command}{"\n"}</span>
              ))}</pre>
              <pre className="cli-output">Website:   <span>http://localhost:8787/</span>{"\n"}WordPress: <span>http://localhost:8787/wp-admin/</span>{"\n\n"}Sources changed; rebuilding…{"\n"}<b>Updated.</b></pre>
            </figure>
            <Link className="home-studio-link" href="/quick-start">Quick Start →</Link>
          </div>
          <div className="home-studio-art">
            <img src={wapuu} alt="Wapuu in a SpacePress astronaut suit hugging the WordPress globe" loading="lazy" decoding="async" />
          </div>
        </div>
      </section>
    </div>
  );
}
