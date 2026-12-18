/**
 * PIPVANA — the landing page's half of the Deriv connection.
 *
 * Three jobs, in the order they matter:
 *
 *  1. Somebody coming back who is already connected never sees this page argue
 *     with them — they go straight to the dashboard.
 *  2. Somebody returning FROM Deriv arrives here with ?code=…, because this
 *     page is the registered redirect. The code is exchanged, then they go on
 *     to the dashboard with a success flag.
 *  3. Get started begins the hop to Deriv rather than following its href —
 *     the href is the fallback for a browser with no JS, and the dashboard
 *     bounces an unconnected visitor straight back.
 */

(function () {
  "use strict";

  var D = window.EvieDeriv;
  if (!D) return; // deriv.js missing → the plain hrefs still work

  var HOME = "/home.html";

  function goHome(connected) {
    window.location.replace(connected ? HOME + "?connected=1" : HOME);
  }

  function banner(message, kind) {
    var el = document.createElement("div");
    el.className = "flash flash--" + (kind || "error");
    el.setAttribute("role", "status");
    el.textContent = message;
    document.body.appendChild(el);
    setTimeout(function () { el.classList.add("is-in"); }, 20);
    setTimeout(function () {
      el.classList.remove("is-in");
      setTimeout(function () { el.remove(); }, 300);
    }, 6000);
  }

  function busy(on) {
    document.querySelectorAll(".js-connect").forEach(function (b) {
      if (on) {
        b.dataset.label = b.textContent;
        b.textContent = "Connecting…";
        b.setAttribute("aria-disabled", "true");
        b.style.pointerEvents = "none";
      } else {
        if (b.dataset.label) b.textContent = b.dataset.label;
        b.removeAttribute("aria-disabled");
        b.style.pointerEvents = "";
      }
    });
  }

  /* ── the first press ──────────────────────────────────────────────────
     Somebody without a Deriv account used to discover that at Deriv's own
     login screen. The first press of Get started asks instead; every press
     after it goes straight through, and so does the first if the card is not
     in the page — connecting must never depend on a bit of markup being
     there. */

  var CHOICE_KEY = "uptick_connect_choice_v1";
  var choice = document.getElementById("connect-choice");

  function answered() {
    try { return localStorage.getItem(CHOICE_KEY) === "1"; } catch (e) { return true; }
  }

  function markAnswered() {
    try { localStorage.setItem(CHOICE_KEY, "1"); } catch (e) {}
  }

  function openChoice() {
    if (!choice) return false;
    choice.hidden = false;
    setTimeout(function () { choice.classList.add("is-in"); }, 10);
    return true;
  }

  function closeChoice() {
    if (!choice) return;
    choice.classList.remove("is-in");
    setTimeout(function () { choice.hidden = true; }, 200);
  }

  function beginConnect() {
    busy(true);
    D.connect().catch(function () {
      busy(false);
      banner("Could not start the Deriv connection. Please try again.");
    });
  }

  if (choice) {
    /* Answered by leaving to sign up: the card stays open behind the new tab,
       so coming back to finish is one press of the button already on screen. */
    document.getElementById("choice-create").addEventListener("click", markAnswered);

    document.getElementById("choice-connect").addEventListener("click", function () {
      markAnswered();
      closeChoice();
      beginConnect();
    });

    choice.addEventListener("click", function (e) {
      // Closing without answering is not an answer: the next press asks again.
      if (e.target.closest("[data-choice-close]")) closeChoice();
    });

    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && !choice.hidden) closeChoice();
    });
  }

  document.querySelectorAll(".js-connect").forEach(function (btn) {
    btn.addEventListener("click", function (e) {
      e.preventDefault();
      // Already connected? No reason to send them round Deriv again.
      if (D.isConnected()) return goHome(false);
      if (!answered() && openChoice()) return;
      beginConnect();
    });
  });

  function explain(message) {
    // A redirect_uri rejection is the one failure the user can actually fix,
    // and Deriv's message never says which URL it received — so say it.
    if (/redirect_uri/i.test(message || "")) {
      console.error("[uptick] Deriv redirect_uri sent:", D.redirectUri());
      return "Deriv rejected the redirect URL. Register this exact URL on the Deriv app: " + D.redirectUri();
    }
    return message || "Connection failed.";
  }

  /* A page behind the connection whose session expired hands its own plain
     words back here (evie_connect_error) — this is where Get started lives. */
  var handoff = "";
  try {
    handoff = sessionStorage.getItem("evie_connect_error") || "";
    if (handoff) sessionStorage.removeItem("evie_connect_error");
  } catch (e) {}

  /* A connection that has run out comes back by itself (owner, 18 Dec 2026).
     Deriv's guide: when the token's expires_in time has passed, or Deriv
     refuses it (401), send the user through the sign-in again. Analysis and
     Pipvana AI hand a refused token back with their words (above), the home
     bot with a flag (pipvana_session_expired), and a stored session past its
     time is the same thing found on arrival. Once per tab
     (pipvana_reconnecting): a second one in the same tab is a refusal, not an
     expiry — Deriv's guide says not to start again then — and the page shows
     the words as it always did. */
  var EXPIRED_KEY = "pipvana_session_expired";  // sessionStorage: scan/deriv.js's handoff
  var RECONNECT_GUARD = "pipvana_reconnecting"; // sessionStorage: one automatic reconnect per tab
  var expiredBack = false;
  try {
    expiredBack = sessionStorage.getItem(EXPIRED_KEY) === "1";
    if (expiredBack) sessionStorage.removeItem(EXPIRED_KEY);
  } catch (e) {}
  function reconnectOnce() {
    try {
      if (sessionStorage.getItem(RECONNECT_GUARD) === "1") return false;
      sessionStorage.setItem(RECONNECT_GUARD, "1");
    } catch (e) { return false; }   // nothing can be counted, so nothing starts by itself
    beginConnect();
    return true;
  }
  var reconnecting = false;

  /* ── a sign-in that came back without a connection ─────────────────
     Owner, 17 Dec 2026: plain words, and no "please connect again" — this
     page starts the same sign-in again by itself, three times at most, with
     a tip each time, then asks for a screenshot in the chat. The dashboard
     (the registered redirect) hands a failed sign-in back here
     (pipvana_connect_failed). The misses are counted in this tab for 15
     minutes, so a refusal that keeps coming back can never become a loop;
     where nothing can be counted, nothing retries by itself. What Deriv said
     goes to the console only. */
  var FAILED_KEY = "pipvana_connect_failed";   // sessionStorage: the dashboard's handoff
  var FAILS_KEY = "pipvana_connect_fails";     // sessionStorage: { n, at } — misses in this tab
  var FAILS_TTL_MS = 15 * 60 * 1000;
  var AUTO_RETRIES = 3;                        // misses 1–3 retry by themselves (owner: 3–5 tries); the 4th stops
  var RETRY_MS = 4000;                         // long enough to read, short enough not to wait
  var retryTimer = 0;
  var retryShown = "";                         // "auto" while counting down, "support" after, "" when shut
  var retryBox = document.getElementById("connect-retry");
  var retryCard = document.getElementById("connect-retry-card");

  function noteFailure() {
    try {
      var raw = JSON.parse(sessionStorage.getItem(FAILS_KEY) || "null");
      var recent = raw && typeof raw.n === "number" && typeof raw.at === "number" && Date.now() - raw.at < FAILS_TTL_MS;
      var n = (recent ? raw.n : 0) + 1;
      sessionStorage.setItem(FAILS_KEY, JSON.stringify({ n: n, at: Date.now() }));
      return n;
    } catch (e) {
      return 99;   // cannot count, so never retry by itself
    }
  }
  function clearFailures() { try { sessionStorage.removeItem(FAILS_KEY); } catch (e) {} }

  /** One element with plain English: the page's translator picks it up as added. */
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function hideRetry() {
    clearTimeout(retryTimer);
    retryShown = "";
    if (!retryBox || retryBox.hidden) return;
    retryBox.classList.remove("is-in");
    setTimeout(function () { if (!retryShown) retryBox.hidden = true; }, 200);
  }
  /** The same sign-in as the Get started button, started by the note. */
  function retryNow() {
    busy(true);
    D.connect().catch(function (e) {
      busy(false);
      console.warn("Deriv sign-in could not start:", e);
      showRetry(99);
    });
  }
  /** The note for miss number `step`: a countdown to the next sign-in while
   *  step <= AUTO_RETRIES, then the way to support. */
  function showRetry(step) {
    if (!retryBox || !retryCard) { banner("We couldn't connect your Deriv account. Please try again."); return; }
    clearTimeout(retryTimer);
    retryCard.textContent = "";
    var bar = null;
    if (step <= AUTO_RETRIES) {
      retryShown = "auto";
      var head = el("div", "retry-head");
      var spin = el("span", "retry-spin");
      spin.setAttribute("aria-hidden", "true");
      var count = el("span", "retry-count", Math.min(step, AUTO_RETRIES) + "/" + AUTO_RETRIES);
      count.setAttribute("translate", "no");
      head.appendChild(spin);
      head.appendChild(el("span", null, "Reconnecting to Deriv…"));
      head.appendChild(count);
      bar = el("div", "retry-bar");
      bar.appendChild(el("i"));
      var actions = el("div", "gate-actions");
      var stop = el("button", "btn btn--lg", "Not now");
      stop.type = "button";
      stop.addEventListener("click", hideRetry);
      actions.appendChild(stop);
      retryCard.appendChild(head);
      retryCard.appendChild(el("p", "gate-p", step <= 1
        ? "Deriv didn't finish connecting your account, so we're trying again for you. On Deriv's page, choose Allow access."
        : "Still not connected, so we're trying again. If it keeps happening, clear your browser's cache or open Pipvana in Google Chrome."));
      retryCard.appendChild(bar);
      retryCard.appendChild(actions);
      retryTimer = setTimeout(retryNow, RETRY_MS);
    } else {
      retryShown = "support";
      var acts = el("div", "gate-actions");
      var ask = el("button", "btn btn--violet btn--lg", "Message support");
      ask.type = "button";
      ask.addEventListener("click", function () {
        hideRetry();
        if (typeof window.PIPVANA_SUPPORT_ASK === "function") window.PIPVANA_SUPPORT_ASK({});
      });
      var again = el("button", "btn btn--lg", "Try again");
      again.type = "button";
      again.addEventListener("click", function () { hideRetry(); beginConnect(); });
      acts.appendChild(ask);
      acts.appendChild(again);
      retryCard.appendChild(el("h2", "gate-t", "We couldn't connect your Deriv account"));
      retryCard.appendChild(el("p", "gate-p", "Please send us a screenshot of this page in the chat, and we'll help you right away. Clearing your browser's cache or opening Pipvana in Google Chrome often fixes it."));
      retryCard.appendChild(acts);
    }
    retryBox.hidden = false;
    // Timeouts, not requestAnimationFrame: rAF waits in a background tab.
    setTimeout(function () { retryBox.classList.add("is-in"); }, 10);
    if (bar) setTimeout(function () { bar.classList.add("go"); }, 40);
  }
  /** Counts the miss and shows the note — unless this browser is still
   *  connected, which simply goes on to the dashboard. */
  function connectFailed(detail) {
    console.warn("Deriv sign-in did not connect:", detail);
    if (/redirect_uri/i.test(detail || "")) console.error("[uptick] Deriv redirect_uri sent:", D.redirectUri());
    if (D.isConnected()) return goHome(false);
    showRetry(noteFailure());
  }
  if (retryBox) {
    retryBox.addEventListener("click", function (e) { if (e.target.closest("[data-retry-close]")) hideRetry(); });
    document.addEventListener("keydown", function (e) { if (e.key === "Escape" && retryShown) hideRetry(); });
  }
  /* Back from Deriv's page (a restored page): the buttons are ready again, and
     a countdown that already left becomes the way to support — never a
     spinner, or a "Connecting…" button, that waits for nothing. */
  window.addEventListener("pageshow", function (e) {
    if (!e.persisted) return;
    busy(false);
    if (retryShown === "auto") showRetry(99);
  });

  var failed = "";
  try {
    failed = sessionStorage.getItem(FAILED_KEY) || "";
    if (failed) sessionStorage.removeItem(FAILED_KEY);
  } catch (e) {}

  var params = new URLSearchParams(window.location.search);

  if (params.has("code") || params.has("error")) {
    /* Only reached if the Deriv app is registered against the root instead of
       the dashboard. Handling it here too means either registration works. */
    busy(true);
    var deriv = params.get("error") || "";
    D.handleRedirect().then(function (r) {
      if (r.status === "connected") { clearFailures(); return goHome(true); }
      busy(false);
      if (r.status === "error") connectFailed((deriv ? deriv + ": " : "") + (r.message || ""));
    });
  } else if (D.isConnected()) {
    goHome(false);
  } else if ((handoff || expiredBack || (D.expiredSession && D.expiredSession())) && reconnectOnce()) {
    reconnecting = true;    // on the way to Deriv's sign-in
  } else if (failed) {
    connectFailed(failed);
  }
  if (handoff && !reconnecting) banner(explain(handoff));
})();
