// PR Describer page. Plain JS, no build step. The server enforces every limit too; the checks here
// only give faster feedback. The page never learns which model wrote a description.

const IDENTITY_KEY = "prd_identity";
const IDENTITY_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

const els = {
  diff: document.getElementById("diff"),
  count: document.getElementById("count"),
  generate: document.getElementById("generate"),
  sample: document.getElementById("sample"),
  status: document.getElementById("status"),
  output: document.getElementById("output"),
  copy: document.getElementById("copy"),
};

let maxChars = 20000; // replaced by the server's value from /api/config
let busy = false;
let current = null; // { text, generationId, tracked }

// Anonymous ID that stays the same across visits, so a person stays in one experiment arm.
// Storage can be blocked (private mode, disabled cookies); then the ID lasts for this page load.
function newId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
}

const identity = (() => {
  try {
    const saved = localStorage.getItem(IDENTITY_KEY);
    if (saved && IDENTITY_PATTERN.test(saved)) return saved;
    const id = newId();
    localStorage.setItem(IDENTITY_KEY, id);
    return id;
  } catch {
    return newId();
  }
})();

const number = (n) => n.toLocaleString("en-US");

function setStatus(message, kind = "info") {
  els.status.textContent = message;
  els.status.dataset.kind = kind;
}

function updateCount() {
  const length = els.diff.value.length;
  els.count.textContent = `${number(length)} / ${number(maxChars)} characters`;
  els.count.toggleAttribute("data-over", length > maxChars);
}

function showPlaceholder(message, loading = false) {
  els.output.textContent = message;
  els.output.toggleAttribute("data-empty", !loading);
  els.output.toggleAttribute("data-loading", loading);
}

// Shows the Markdown as text, with headings picked out. Built with text nodes only, never HTML,
// because the description is model output.
function showDescription(text) {
  els.output.removeAttribute("data-empty");
  els.output.removeAttribute("data-loading");
  els.output.replaceChildren();
  text.split("\n").forEach((line, i) => {
    if (i > 0) els.output.append("\n");
    if (/^#{1,6}\s/.test(line)) {
      const span = document.createElement("span");
      span.className = "heading";
      span.textContent = line;
      els.output.append(span);
    } else {
      els.output.append(line);
    }
  });
}

function setBusy(value) {
  busy = value;
  els.generate.disabled = value;
  els.sample.disabled = value;
  els.generate.textContent = value ? "Writing…" : "Write description";
}

function messageFor(status, body) {
  if (status === 503 && body?.error === "demo limit reached") return "Demo limit reached. Thanks for trying it!";
  if (status === 429) return "You've reached the hourly limit. Try again later.";
  if (status === 413) return `That diff is too long. The limit is ${number(maxChars)} characters.`;
  if (status === 400 && typeof body?.error === "string") return body.error;
  if (status === 422) return "Claude couldn't write a description for this diff. Try a different change.";
  return "Something went wrong. Try again in a moment.";
}

async function generate() {
  if (busy) return;
  const diff = els.diff.value;
  if (diff.trim() === "") {
    setStatus("Paste a diff first.", "error");
    els.diff.focus();
    return;
  }
  if (diff.length > maxChars) {
    setStatus(
      `That diff is ${number(diff.length)} characters. The limit is ${number(maxChars)}, so try a smaller change.`,
      "error",
    );
    return;
  }

  setBusy(true);
  current = null;
  els.copy.disabled = true;
  els.copy.textContent = "Copy";
  setStatus("Writing your description…");
  showPlaceholder("Reading the diff…", true);

  try {
    const res = await fetch("/api/generate", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ diff, identity }),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok || typeof body?.text !== "string") {
      setStatus(messageFor(res.status, body), "error");
      showPlaceholder("Your description appears here.");
      return;
    }
    current = { text: body.text, generationId: body.generationId, tracked: false };
    showDescription(body.text);
    els.copy.disabled = false;
    setStatus("Done. Check it over, then copy it into your pull request.");
  } catch {
    setStatus("Couldn't reach the server. Check your connection and try again.", "error");
    showPlaceholder("Your description appears here.");
  } finally {
    setBusy(false);
  }
}

async function writeClipboard(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Older browsers or a blocked clipboard API: copy through a temporary textarea.
    const scratch = document.createElement("textarea");
    scratch.value = text;
    scratch.setAttribute("readonly", "");
    scratch.style.position = "fixed";
    scratch.style.opacity = "0";
    document.body.append(scratch);
    scratch.select();
    const ok = document.execCommand("copy");
    scratch.remove();
    return ok;
  }
}

async function copy() {
  if (!current) return;
  const ok = await writeClipboard(current.text);
  if (!ok) {
    setStatus("Couldn't copy automatically. Select the text and copy it yourself.", "error");
    return;
  }
  els.copy.textContent = "Copied";
  setStatus("Copied to your clipboard.");
  // One copy event per generation, however many times the button is pressed.
  if (!current.tracked) {
    current.tracked = true;
    fetch("/api/track", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ identity, generationId: current.generationId }),
      keepalive: true,
    }).catch(() => {});
  }
}

async function loadSample() {
  try {
    const res = await fetch("/sample.diff");
    if (!res.ok) throw new Error();
    els.diff.value = await res.text();
    updateCount();
    setStatus("Sample loaded: a retry-with-backoff change to an HTTP client. Press Write description.");
  } catch {
    setStatus("Couldn't load the sample. Paste your own diff instead.", "error");
  }
}

els.diff.addEventListener("input", () => {
  updateCount();
  if (els.status.dataset.kind === "error") setStatus("");
});
els.generate.addEventListener("click", generate);
els.sample.addEventListener("click", loadSample);
els.copy.addEventListener("click", copy);
els.diff.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) generate();
});

fetch("/api/config")
  .then((res) => (res.ok ? res.json() : null))
  .then((config) => {
    if (Number.isInteger(config?.maxDiffChars)) maxChars = config.maxDiffChars;
  })
  .catch(() => {})
  .finally(updateCount);
