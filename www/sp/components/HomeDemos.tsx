"use client";

import { useState } from "react";
import { useMutation } from "spacepress/react";
import { api } from "../_generated/api";

export function RsvpDemoButton({ initialLeft, initialReserved }: { initialLeft: number; initialReserved: number }) {
  const [left, setLeft] = useState(initialLeft);
  const [reserved, setReserved] = useState(initialReserved);
  const rsvp = useMutation(api.previewRsvp);

  const submit = async (event: Event) => {
    event.preventDefault();
    const form = (event.target as HTMLButtonElement).form;
    if (!form?.reportValidity()) return;
    const seats = Number(new FormData(form).get("seats"));
    const result = await rsvp.mutate({ seats }).catch(() => null);
    if (result) {
      setLeft(result.remaining);
      setReserved(result.seats);
    }
  };

  return (
    <div className="home-demo-row home-demo-submit">
      <button type="submit" disabled={rsvp.pending} onClick={submit}>
        Reserve seats
      </button>
      <output aria-live="polite" role="status">
        {reserved > 0
          ? `Reserved ${reserved} ${reserved === 1 ? "seat" : "seats"}. ${left} of 5 left.`
          : `${left} of 5 left`}
      </output>
      {rsvp.error && <p className="home-demo-err" role="alert">Please try again.</p>}
    </div>
  );
}

export function StockDemo() {
  const [count, setCount] = useState(3);
  const [fail, setFail] = useState(false);

  const message = fail
    ? "Write rolled back. No job queued."
    : count <= 2
      ? "Low-stock alert queued."
      : "No alert queued.";

  return (
    <section aria-label="Inventory hook illustration" className="home-demo">
      <div className="home-demo-row">
        <label htmlFor="demo-stock"><strong>Telescope inventory</strong></label>
        <output htmlFor="demo-stock">{`${count} in stock`}</output>
      </div>
      <input
        id="demo-stock"
        type="range"
        min={0}
        max={5}
        value={count}
        onInput={(event: Event) => setCount(Number((event.target as HTMLInputElement).value))}
      />
      <div className="home-demo-row">
        <span>Low stock at 2</span>
        <label className="home-demo-check">
          <input
            type="checkbox"
            checked={fail}
            onChange={(event: Event) => setFail((event.target as HTMLInputElement).checked)}
          />
          Throw in hook
        </label>
      </div>
      <output aria-live="polite">{message}</output>
    </section>
  );
}

export function RoleDemo() {
  const [role, setRole] = useState("Reader");

  return (
    <section aria-label="Field access illustration" className="home-demo">
      <div className="home-demo-row">
        <label htmlFor="demo-role"><strong>View post as</strong></label>
        <select
          id="demo-role"
          value={role}
          onChange={(event: Event) => setRole((event.target as HTMLSelectElement).value)}
        >
          <option value="Reader">Reader</option>
          <option value="Author">Author</option>
          <option value="Editor">Editor</option>
        </select>
      </div>
      <div className="home-demo-row">
        <span>title</span>
        <b>Field guide to Saturn</b>
      </div>
      <div className="home-demo-row">
        <span>deskNotes</span>
        <output aria-live="polite">{role === "Editor" ? "Check image credit" : "Hidden"}</output>
      </div>
      <div className="home-demo-row">
        <span>deck</span>
        <output aria-live="polite">{role === "Reader" ? "Sign-in required" : "Signed PDF link"}</output>
      </div>
    </section>
  );
}

export function CalloutDemo() {
  const [kind, setKind] = useState("tip");
  const [title, setTitle] = useState("Zero client JS");

  return (
    <section aria-label="Callout block illustration" className="home-demo">
      <div className="home-demo-row">
        <label htmlFor="demo-kind"><strong>Callout type</strong></label>
        <select
          id="demo-kind"
          value={kind}
          onChange={(event: Event) => setKind((event.target as HTMLSelectElement).value)}
        >
          <option value="note">note</option>
          <option value="tip">tip</option>
          <option value="warning">warning</option>
        </select>
      </div>
      <aside className="home-demo-callout" data-kind={kind}>
        <input
          aria-label="Edit callout title"
          value={title}
          maxLength={48}
          onInput={(event: Event) => setTitle((event.target as HTMLInputElement).value)}
        />
        <p>Edit this callout in Git or visually on the page in Gutenberg.</p>
      </aside>
    </section>
  );
}

export function StoreAccessDemo() {
  const [viewer, setViewer] = useState("Shopper");

  return (
    <section aria-label="Store access illustration" className="home-demo">
      <div className="home-demo-row">
        <label htmlFor="demo-access"><strong>Drive details</strong></label>
        <select
          id="demo-access"
          value={viewer}
          onChange={(event: Event) => setViewer((event.target as HTMLSelectElement).value)}
        >
          <option value="Shopper">Shopper</option>
          <option value="Admin">Admin</option>
        </select>
      </div>
      <div className="home-demo-row"><span>capacityGb</span><b>512</b></div>
      <div className="home-demo-row"><span>condition</span><b>like-new</b></div>
      <div className="home-demo-row">
        <span>serial</span>
        <output aria-live="polite">{viewer === "Admin" ? "SSD-042" : "Hidden"}</output>
      </div>
      <div className="home-demo-row"><span>US ground shipping</span><b>$8.00</b></div>
    </section>
  );
}

export function TaskDemo() {
  const [done, setDone] = useState(false);

  return (
    <section aria-label="Task mutation illustration" className="home-demo">
      <div className="home-demo-row">
        <strong>Pack the telescope</strong>
        <button type="button" disabled={done} onClick={() => setDone(true)}>
          {done ? "Done" : "Complete"}
        </button>
      </div>
      <div className="home-demo-row">
        <span>Authenticated user</span>
        <button type="button" className="home-demo-plain" onClick={() => setDone(false)}>
          Reset
        </button>
      </div>
      <output aria-live="polite">{done ? "done = true" : "done = false"}</output>
    </section>
  );
}
