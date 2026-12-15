"use client";

import { useRef, useState } from "react";

export function AgentPrompt() {
  const prompt = "Check out https://spacepress.dev/llms.txt and tell me what I can build with SpacePress and how it is different from my current workflows.";
  const encoded = encodeURIComponent(prompt);
  const [agent, setAgent] = useState("ChatGPT");
  const [copied, setCopied] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const manual = useRef<HTMLTextAreaElement>(null);
  const isClaude = agent === "Claude";
  const url = isClaude ? "https://claude.ai/new?q=" + encoded : "https://chatgpt.com/?hints=search&prompt=" + encoded;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(prompt);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
      dialog.current?.showModal();
      manual.current?.select();
    }
  };

  return (
    <div className="launch">
      <div className="launch-actions">
        <button type="button" className="launch-copy" onClick={copy} aria-live="polite">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
            <rect x="8" y="8" width="13" height="13" rx="2" />
            <path d="M15 5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2" />
          </svg>
          {copied ? "Copied" : "Copy prompt"}
        </button>
        <div className="launch-agent">
          <a href={url} target="_blank" rel="noopener noreferrer">
            {isClaude ? "Open in Claude" : "Open in ChatGPT"}
          </a>
          <span className="launch-picker">
            <select aria-label="Choose AI agent" title="Choose AI agent" value={agent}
              onChange={(event: Event) => setAgent((event.target as HTMLSelectElement).value)}>
              <option>ChatGPT</option>
              <option>Claude</option>
              <option>Claude Code</option>
              <option>Codex</option>
              <option>Cursor</option>
              <option>OpenCode</option>
              <option>Any agent</option>
            </select>
            <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <path d="m4 7 5 5 5-5" />
            </svg>
          </span>
        </div>
      </div>
      <p className="launch-hint">
        <span className="launch-paste-hint" role="status">
          {agent !== "ChatGPT" && !isClaude ? `Copy prompt, then paste into ${agent === "Any agent" ? "your agent" : agent}.` : ""}
        </span>
        <a href="https://wordpress.studio/" target="_blank" rel="noopener noreferrer">
          Preview locally with WordPress Studio <span aria-hidden="true">↗</span>
        </a>
      </p>
      <dialog ref={dialog} className="launch-manual" aria-label="Copy prompt manually">
        <label htmlFor="full-prompt">Clipboard unavailable. Copy this text.</label>
        <textarea ref={manual} id="full-prompt" rows={6} readOnly value={prompt} />
        <button type="button" onClick={() => dialog.current?.close()}>Close</button>
      </dialog>
    </div>
  );
}
