/* SS Growth Automation: booking funnel + tracking (/grow, /grow/thank-you).
   Events are queued and sent in small batches (a few seconds apart, straight away for
   form steps and bookings, and on the way out when the tab is hidden or closed).
   Where they go:
     - Supabase (default): set supabaseUrl + supabaseKey. Tables and the track() function
       come from funnel-setup/supabase.sql. The key is the public "publishable"/anon key,
       which can only call track(); it can't read anything.
     - or any webhook that accepts a JSON POST (n8n, Zapier, the Google Sheet script in
       funnel-setup/leads-sheet.gs): set endpoint instead. */
(function () {
  "use strict";

  var CONFIG = {
    // Supabase project URL (https://xxxx.supabase.co) and its publishable/anon key.
    supabaseUrl: "https://tiuebyokvwzcygpwiojt.supabase.co",
    supabaseKey: "sb_publishable_PjlPXrZJrHxiYLW1l27AWg_UPINiQOX",
    // Alternative: a webhook URL. If both are empty, nothing is sent and events only go to the console.
    endpoint: "",
    calendly: "https://calendly.com/salvador-ai/new-meeting",
    thankYou: "/grow/thank-you"
  };

  /* ---------- storage that never throws (private mode, blocked cookies) ---------- */
  function store(kind) {
    try { var s = window[kind]; s.setItem("_t", "1"); s.removeItem("_t"); return s; }
    catch (e) { var m = {}; return { getItem: function (k) { return k in m ? m[k] : null; }, setItem: function (k, v) { m[k] = String(v); }, removeItem: function (k) { delete m[k]; } }; }
  }
  var LS = store("localStorage"), SS = store("sessionStorage");
  function readJSON(s, k) { try { return JSON.parse(s.getItem(k)) || null; } catch (e) { return null; } }
  function writeJSON(s, k, v) { try { s.setItem(k, JSON.stringify(v)); } catch (e) {} }
  function uid() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, function (c) { var r = Math.random() * 16 | 0; return (c === "x" ? r : (r & 3 | 8)).toString(16); });
  }
  function $(s, r) { return (r || document).querySelector(s); }
  function $$(s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); }
  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }

  /* ---------- who is this, and where did they come from ---------- */
  var PAGE = document.body.getAttribute("data-page") || location.pathname;
  var LEAD_ID = LS.getItem("ssg_lid") || uid();
  LS.setItem("ssg_lid", LEAD_ID);
  var SESSION_ID = SS.getItem("ssg_sid");
  var NEW_SESSION = !SESSION_ID;
  if (NEW_SESSION) {
    SESSION_ID = uid();
    SS.setItem("ssg_sid", SESSION_ID);
    LS.setItem("ssg_visits", String((parseInt(LS.getItem("ssg_visits"), 10) || 0) + 1));
  }

  var ATTR_KEYS = ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term", "ref", "gclid", "fbclid", "li_fat_id", "msclkid"];
  var params = new URLSearchParams(location.search);
  var touch = {};
  ATTR_KEYS.forEach(function (k) { var v = params.get(k); if (v) touch[k] = v.slice(0, 200); });
  var hasTouch = Object.keys(touch).length > 0;
  var nowISO = function () { return new Date().toISOString(); };

  var first = readJSON(LS, "ssg_first");
  if (!first) {
    first = Object.assign({}, touch, { referrer: document.referrer || "", landing_url: location.href.split("#")[0], first_seen: nowISO() });
    writeJSON(LS, "ssg_first", first);
  }
  if (hasTouch) writeJSON(LS, "ssg_last", touch);
  var last = readJSON(LS, "ssg_last") || {};
  // event-level attribution comes from one touch, never a mix of two campaigns
  var att = Object.keys(last).length ? last : first;

  function deviceType() {
    var w = Math.min(screen.width, screen.height);
    if (/Mobi|Android|iPhone/i.test(navigator.userAgent) || w < 500) return "mobile";
    if (/iPad|Tablet/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && w < 1100)) return "tablet";
    return "desktop";
  }
  var DEVICE = deviceType();

  /* ---------- sending (queued, batched) ---------- */
  var SB = CONFIG.supabaseUrl && CONFIG.supabaseKey;
  var queue = [], flushTimer = null;
  function post(batch, leaving) {
    if (SB) {
      var body = JSON.stringify({ events: batch });
      try {
        fetch(CONFIG.supabaseUrl.replace(/\/+$/, "") + "/rest/v1/rpc/track", {
          method: "POST", credentials: "omit", keepalive: body.length < 60000,
          headers: { "Content-Type": "application/json", "apikey": CONFIG.supabaseKey },
          body: body
        }).then(function (r) {
          // one retry for anything that didn't land (network blip, project waking up)
          if (!r.ok && !leaving) setTimeout(function () { post(batch, true); }, 4000);
        }, function () { if (!leaving) setTimeout(function () { post(batch, true); }, 4000); });
      } catch (e) {}
      return;
    }
    var raw = JSON.stringify(batch);
    if (leaving && navigator.sendBeacon) {
      try { if (navigator.sendBeacon(CONFIG.endpoint, new Blob([raw], { type: "text/plain;charset=UTF-8" }))) return; } catch (e) {}
    }
    try {
      fetch(CONFIG.endpoint, { method: "POST", mode: "no-cors", credentials: "omit", keepalive: raw.length < 60000, headers: { "Content-Type": "text/plain;charset=UTF-8" }, body: raw });
    } catch (e) {}
  }
  function flush(leaving) {
    clearTimeout(flushTimer); flushTimer = null;
    while (queue.length && (SB || CONFIG.endpoint)) post(queue.splice(0, 40), leaving);
  }
  function send(payload, now) {
    if (!SB && !CONFIG.endpoint) {
      (window.ssgEvents = window.ssgEvents || []).push(payload);
      if (window.console && console.debug) console.debug("[funnel]", payload.event, payload);
      return;
    }
    queue.push(payload);
    if (now) flush(false);
    else if (!flushTimer) flushTimer = setTimeout(function () { flush(false); }, 3000);
  }

  function savedContact() { return readJSON(LS, "ssg_contact") || {}; }

  // What we know about this person, attached to every update of their row in the Leads tab.
  // Contact details ride along every time, so one lost request never loses them.
  function leadContext() {
    var c = savedContact();
    return {
      name: c.name || "", email: c.email || "", phone: c.phone || "",
      device: DEVICE,
      visits: parseInt(LS.getItem("ssg_visits"), 10) || 1,
      vsl_watched_pct: parseInt(LS.getItem("ssg_vsl_landing"), 10) || 0,
      thank_you_video_pct: parseInt(LS.getItem("ssg_vsl_thankyou"), 10) || 0,
      first_seen: first.first_seen || "",
      referrer: first.referrer || "",
      landing_url: first.landing_url || "",
      utm_source: first.utm_source || "", utm_medium: first.utm_medium || "", utm_campaign: first.utm_campaign || "",
      utm_content: first.utm_content || "", utm_term: first.utm_term || "", ref: first.ref || "",
      last_utm_source: last.utm_source || "", last_utm_campaign: last.utm_campaign || ""
    };
  }

  var URGENT = { apply_step1: 1, apply_step2: 1, call_booked: 1, honeypot_hit: 1 };
  function track(event, data, lead) {
    var p = {
      event: event,
      ts: nowISO(),
      lead_id: LEAD_ID,
      session_id: SESSION_ID,
      page: PAGE,
      utm_source: att.utm_source || "",
      utm_medium: att.utm_medium || "",
      utm_campaign: att.utm_campaign || "",
      utm_content: att.utm_content || "",
      ref: att.ref || "",
      device: DEVICE,
      data: data || {}
    };
    if (lead) p.lead = Object.assign(leadContext(), lead);
    send(p, !!URGENT[event]);
  }
  window.ssgTrack = track;

  /* ---------- page view, scroll, time on page, sections, clicks ---------- */
  track("page_view", {
    title: document.title,
    url: location.href.split("#")[0],
    referrer: document.referrer || "",
    new_session: NEW_SESSION,
    visit_number: parseInt(LS.getItem("ssg_visits"), 10) || 1,
    screen: screen.width + "x" + screen.height,
    viewport: innerWidth + "x" + innerHeight,
    language: navigator.language || "",
    timezone: (Intl.DateTimeFormat().resolvedOptions().timeZone) || "",
    user_agent: navigator.userAgent,
    first_touch: first
  });

  var maxScroll = 0, scrollMarks = {}, visibleMs = 0, visibleSince = document.hidden ? 0 : Date.now();
  function onScroll() {
    var h = document.documentElement.scrollHeight - innerHeight;
    var pct = h > 0 ? Math.min(100, Math.round(scrollY / h * 100)) : 100;
    if (pct > maxScroll) maxScroll = pct;
    [25, 50, 75, 100].forEach(function (m) {
      if (pct >= m && !scrollMarks[m]) { scrollMarks[m] = 1; track("scroll_depth", { pct: m }); }
    });
  }
  var scrollTick = false;
  addEventListener("scroll", function () {
    if (scrollTick) return; scrollTick = true;
    setTimeout(function () { scrollTick = false; onScroll(); }, 250);
  }, { passive: true });

  function secondsOnPage() { return Math.round((visibleMs + (visibleSince ? Date.now() - visibleSince : 0)) / 1000); }
  document.addEventListener("visibilitychange", function () {
    if (document.hidden) {
      if (visibleSince) { visibleMs += Date.now() - visibleSince; visibleSince = 0; }
      track("page_leave", { seconds_on_page: secondsOnPage(), max_scroll_pct: maxScroll, step: currentStep() });
      flush(true);
    } else {
      visibleSince = Date.now();
      track("page_return", { seconds_on_page: secondsOnPage() });
    }
  });
  addEventListener("pagehide", function () { flush(true); });

  if ("IntersectionObserver" in window) {
    var seen = {};
    // a section counts as seen once its top reaches the upper 60% of the screen (works for tall sections on small phones)
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        var name = en.target.getAttribute("data-section") || en.target.id;
        if (en.isIntersecting && !seen[name]) { seen[name] = 1; track("section_view", { section: name, seconds_on_page: secondsOnPage() }); }
      });
    }, { threshold: 0, rootMargin: "0px 0px -40% 0px" });
    $$("[data-section], #apply").forEach(function (el) { io.observe(el); });
  }

  document.addEventListener("click", function (e) {
    var t = e.target.closest && e.target.closest("[data-track], a[href]");
    if (!t) return;
    var name = t.getAttribute("data-track");
    if (name) track("click", { name: name, text: (t.textContent || "").trim().slice(0, 80) });
    else if (t.hostname && t.hostname !== location.hostname) track("click", { name: "outbound_link", href: t.href });
  });

  /* ---------- videos (YouTube, with watch tracking) ---------- */
  var PLAY = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4.5v15l13-7.5z"/></svg>';
  var ytReady = null;
  function loadYT() {
    if (ytReady) return ytReady;
    ytReady = new Promise(function (res, rej) {
      if (window.YT && YT.Player) return res();
      var prev = window.onYouTubeIframeAPIReady;
      window.onYouTubeIframeAPIReady = function () { if (prev) prev(); res(); };
      var s = document.createElement("script");
      s.src = "https://www.youtube.com/iframe_api";
      s.onerror = rej;
      document.head.appendChild(s);
      setTimeout(rej, 6000); // no-op once resolved
    });
    return ytReady;
  }
  function ytId(v) {
    v = (v || "").trim();
    var m = v.match(/(?:youtu\.be\/|v=|embed\/|shorts\/|live\/)([\w-]{11})/);
    return m ? m[1] : (/^[\w-]{11}$/.test(v) ? v : "");
  }

  var hasVideo = false;
  function initVSL(el) {
    var id = ytId(el.getAttribute("data-youtube"));
    var src = (el.getAttribute("data-src") || "").trim();
    var name = el.getAttribute("data-vsl") || "video";
    if (!id && !src) {
      // no video yet: hide the whole slot instead of showing a placeholder
      var wrap = el.closest(".vsl-wrap") || el;
      wrap.hidden = true;
      return;
    }
    hasVideo = true;
    var len = el.getAttribute("data-length");
    el.innerHTML = '<button class="vsl-poster" type="button" aria-label="Play video">' +
      '<span class="vsl-play">' + PLAY + "</span>" + (len ? '<span class="vsl-len">' + esc(len) + "</span>" : "") + "</button>";
    var poster = el.firstChild;
    if (src) {
      // self-hosted video file (data-src), with an optional cover image (data-poster)
      var cover = el.getAttribute("data-poster") || "";
      if (cover) poster.style.backgroundImage = "url(" + cover + ")";
      poster.addEventListener("click", function () { playFile(el, src, cover, name, poster); }, { once: true });
      return;
    }
    var hi = new Image();
    hi.onload = function () { poster.style.backgroundImage = "url(" + (hi.naturalWidth > 200 ? hi.src : "https://i.ytimg.com/vi/" + id + "/hqdefault.jpg") + ")"; };
    hi.onerror = function () { poster.style.backgroundImage = "url(https://i.ytimg.com/vi/" + id + "/hqdefault.jpg)"; };
    hi.src = "https://i.ytimg.com/vi/" + id + "/maxresdefault.jpg";
    poster.addEventListener("click", function () { playVSL(el, id, name, poster); }, { once: true });
  }

  function playVSL(el, id, name, poster) {
    track("video_click", { video: name });
    var key = "ssg_vsl_" + name;
    var maxPct = parseInt(LS.getItem(key), 10) || 0, marks = {}, watched = 0, timer = null, started = false, player;
    // the poster stays on top (as a loading state) until the player is ready
    poster.classList.add("is-loading");
    poster.disabled = true;
    var holder = document.createElement("div");
    el.insertBefore(holder, poster);
    function dropPoster() { if (poster.parentNode) poster.parentNode.removeChild(poster); }

    function progress(pct) {
      if (pct > maxPct) { maxPct = pct; LS.setItem(key, String(pct)); }
      [25, 50, 75, 95].forEach(function (m) {
        if (pct >= m && !marks[m]) {
          marks[m] = 1;
          var lead = {}; lead[name === "landing" ? "vsl_watched_pct" : "thank_you_video_pct"] = maxPct;
          track("video_progress", { video: name, pct: m, seconds_watched: watched }, lead);
        }
      });
    }
    function tick() {
      try {
        var d = player.getDuration(), t = player.getCurrentTime();
        watched++;
        if (d > 0) progress(Math.floor(t / d * 100));
      } catch (e) {}
    }
    function fallback() {
      el.innerHTML = '<iframe src="https://www.youtube-nocookie.com/embed/' + id + '?autoplay=1&rel=0&playsinline=1" title="Video" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen></iframe>';
      track("video_play", { video: name, tracking: "basic" });
    }
    loadYT().then(function () {
      var vars = { autoplay: 1, rel: 0, playsinline: 1, modestbranding: 1 };
      if (/^https?:/.test(location.origin)) vars.origin = location.origin;
      player = new YT.Player(holder, {
        host: "https://www.youtube-nocookie.com",
        videoId: id,
        playerVars: vars,
        events: {
          onReady: function (e) { dropPoster(); try { e.target.playVideo(); } catch (x) {} },
          onStateChange: function (e) {
            if (e.data === YT.PlayerState.PLAYING) {
              if (!started) { started = true; track("video_play", { video: name }); }
              clearInterval(timer); timer = setInterval(tick, 1000);
            } else {
              clearInterval(timer);
              if (e.data === YT.PlayerState.PAUSED) track("video_pause", { video: name, seconds_watched: watched, pct: maxPct });
              if (e.data === YT.PlayerState.ENDED) { progress(100); track("video_complete", { video: name, seconds_watched: watched }); }
            }
          }
        }
      });
    }, fallback);
  }
  // watch tracking shared by self-hosted videos: play, 25/50/75/95%, pause, complete
  function videoTracker(name) {
    var key = "ssg_vsl_" + name;
    var maxPct = parseInt(LS.getItem(key), 10) || 0, marks = {}, watched = 0, timer = null, started = false;
    function progress(pct) {
      if (pct > maxPct) { maxPct = pct; LS.setItem(key, String(pct)); }
      [25, 50, 75, 95].forEach(function (m) {
        if (pct >= m && !marks[m]) {
          marks[m] = 1;
          var lead = {}; lead[name === "landing" ? "vsl_watched_pct" : "thank_you_video_pct"] = maxPct;
          track("video_progress", { video: name, pct: m, seconds_watched: watched }, lead);
        }
      });
    }
    return {
      progress: progress,
      playing: function () {
        if (!started) { started = true; track("video_play", { video: name }); }
        clearInterval(timer); timer = setInterval(function () { watched++; }, 1000);
      },
      paused: function () { clearInterval(timer); track("video_pause", { video: name, seconds_watched: watched, pct: maxPct }); },
      ended: function () { clearInterval(timer); progress(100); track("video_complete", { video: name, seconds_watched: watched }); }
    };
  }

  function playFile(el, src, cover, name, poster) {
    track("video_click", { video: name });
    var t = videoTracker(name);
    var v = document.createElement("video");
    v.controls = true;
    v.playsInline = true;
    v.setAttribute("playsinline", "");
    v.setAttribute("controlslist", "nodownload");
    v.preload = "auto";
    if (cover) v.poster = cover;
    v.src = src;
    el.insertBefore(v, poster);
    // the cover stays on top (as a loading state) until the video actually plays
    poster.classList.add("is-loading");
    poster.disabled = true;
    function dropPoster() { if (poster.parentNode) poster.parentNode.removeChild(poster); }
    v.addEventListener("playing", function () { dropPoster(); t.playing(); });
    v.addEventListener("pause", function () { if (!v.ended) t.paused(); });
    v.addEventListener("ended", function () { t.ended(); });
    v.addEventListener("timeupdate", function () { if (v.duration > 0) t.progress(Math.floor(v.currentTime / v.duration * 100)); });
    v.addEventListener("error", function () { dropPoster(); track("video_error", { video: name }); });
    var p = v.play();
    // if the browser blocks playback with sound, show the player's own controls so one more tap starts it
    if (p && p.catch) p.catch(function () { dropPoster(); });
  }

  $$(".vsl[data-vsl]").forEach(initVSL);
  // copy that only makes sense with (or without) a video
  $$("[data-if-video]").forEach(function (n) { n.hidden = !hasVideo; });
  $$("[data-if-novideo]").forEach(function (n) { n.hidden = hasVideo; });

  /* ---------- thank-you page ---------- */
  var fname = SS.getItem("ssg_first_name") || savedContact().first || "";
  if (fname) $$("[data-first-name]").forEach(function (n) { n.textContent = fname; n.parentNode.hidden = false; });

  // Bookings made outside the popup (new-tab fallback) arrive here through Calendly's
  // "redirect after booking" setting, which adds event details to the URL.
  if (PAGE === "thank-you") {
    var start = params.get("event_start_time") || "";
    var viaRedirect = start || params.get("invitee_email") || params.get("booked") === "1";
    if (viaRedirect) {
      var upd = { status: "Booked" };
      if (start) upd.meeting_time = start;
      if (params.get("invitee_email") && !savedContact().email) upd.email = params.get("invitee_email").toLowerCase();
      if (LS.getItem("ssg_booked") !== "1") {
        LS.setItem("ssg_booked", "1");
        upd.booked_at = nowISO();
        track("call_booked", { via: "calendly_redirect", meeting_time: start }, upd);
      } else if (start) {
        track("meeting_time", { meeting_time: start }, upd);
      }
      // keep booking details out of the address bar
      try { history.replaceState(null, "", location.pathname); } catch (e) {}
    }
  }

  /* ---------- the application ---------- */
  var form1 = $("#apply-form");
  var modal = $("#apply-modal");
  function currentStep() { return modal && modal.open ? modal.getAttribute("data-step") : (form1 ? "1" : "-"); }
  if (!form1 || !modal) return;

  var form2 = $("#pane-2"), pane3 = $("#pane-3"), calFrame = $("#cal-frame");
  var contact = savedContact();
  var answers = readJSON(LS, "ssg_answers") || null;

  // bring back what they typed last time on this device
  ["name", "email", "phone"].forEach(function (k) { if (contact[k]) form1.elements[k].value = contact[k]; });

  function setErr(input, errEl, bad) {
    input.setAttribute("aria-invalid", bad ? "true" : "false");
    if (errEl) errEl.classList.toggle("on", bad);
    if (bad) input.setAttribute("aria-describedby", errEl.id); else input.removeAttribute("aria-describedby");
  }

  // an error goes away as soon as they start fixing it
  document.addEventListener("input", function (e) {
    var t = e.target;
    if (!t.getAttribute || t.getAttribute("aria-invalid") !== "true") return;
    t.setAttribute("aria-invalid", "false");
    var id = t.getAttribute("aria-describedby");
    if (id && document.getElementById(id)) document.getElementById(id).classList.remove("on");
    t.removeAttribute("aria-describedby");
  });

  var started1 = false;
  var touched = false; // any sign of a person in the form (bots that fill the trap usually skip these)
  function markTouched() { touched = true; if (!started1) { started1 = true; track("form_start", { form: "apply" }); } }
  ["pointerdown", "keydown", "input", "change"].forEach(function (t) { form1.addEventListener(t, markTouched, true); });
  form1.addEventListener("focusin", function () { touched = true; if (!started1) { started1 = true; track("form_start", { form: "apply" }); } });
  $$("input", form1).forEach(function (inp) {
    inp.addEventListener("change", function () { if (inp.value.trim() && !inp.classList.contains("hp")) track("field_filled", { form: "apply", field: inp.name }); });
  });

  var calNeedsInit = true;
  form1.addEventListener("submit", function (e) {
    e.preventDefault();
    // spam trap: only bots fill it without ever touching a real field; anything else is logged, never dropped
    var hp = form1.elements.hp_x7 ? form1.elements.hp_x7.value : "";
    if (hp) {
      track("honeypot_hit", { len: hp.length, touched_form: touched });
      if (!touched) return;
    }
    var name = form1.elements.name, email = form1.elements.email, phone = form1.elements.phone;
    var badName = name.value.trim().length < 2;
    var badEmail = !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.value.trim());
    var badPhone = phone.value.replace(/\D/g, "").length < 7;
    setErr(name, $("#a-name-err"), badName);
    setErr(email, $("#a-email-err"), badEmail);
    setErr(phone, $("#a-phone-err"), badPhone);
    if (badName || badEmail || badPhone) {
      track("form_error", { form: "apply", fields: [badName && "name", badEmail && "email", badPhone && "phone"].filter(Boolean).join(",") });
      (badName ? name : badEmail ? email : phone).focus();
      return;
    }
    var full = name.value.trim().replace(/\s+/g, " ");
    var newEmail = email.value.trim().toLowerCase();
    // a different email on this device is a different person (or a corrected typo): start fresh
    if (contact.email && contact.email !== newEmail) {
      LEAD_ID = uid();
      LS.setItem("ssg_lid", LEAD_ID);
      ["ssg_answers", "ssg_booked", "ssg_vsl_landing", "ssg_vsl_thankyou", "ssg_q_draft"].forEach(function (k) { LS.removeItem(k); });
      answers = null;
      form2.reset();
    }
    if (contact.email !== newEmail || contact.name !== full) calNeedsInit = true;
    contact = { name: full, first: full.split(" ")[0], last: full.split(" ").slice(1).join(" "), email: newEmail, phone: phone.value.trim() };
    writeJSON(LS, "ssg_contact", contact);
    SS.setItem("ssg_first_name", contact.first);
    track("apply_step1", { form: "apply", name: contact.name, email: contact.email, phone: contact.phone },
      { status: "Applied", applied_at: nowISO(), suspect: hp ? "honeypot filled" : "" });
    openModal(answers ? 3 : 2);
  });

  function setStep(n) {
    modal.setAttribute("data-step", String(n));
    $("#m-count").textContent = "Step " + n + " of 3";
    $$(".m-steps i", modal).forEach(function (i, idx) { i.classList.toggle("on", idx < n); });
    form2.hidden = n !== 2;
    pane3.hidden = n !== 3;
    modal.setAttribute("aria-labelledby", n === 3 ? "cal-title" : "m-title");
    if (n === 3) {
      loadCalendly();
      setTimeout(function () { var h = $("#cal-title"); if (h) h.focus({ preventScroll: true }); }, 60);
    }
  }

  // the phone back button / swipe closes the popup instead of leaving the page
  var historyPushed = false;
  function openModal(step) {
    setStep(step);
    if (modal.showModal) { if (!modal.open) modal.showModal(); }
    else { modal.setAttribute("open", ""); modal.classList.add("no-dialog"); }
    document.documentElement.style.overflow = "hidden";
    if (!historyPushed) { try { history.pushState({ ssgModal: 1 }, ""); historyPushed = true; } catch (e) {} }
    track("popup_open", { step: step });
    if (step === 2) setTimeout(function () { var w = $("#q-website"); if (w && !w.value) w.focus(); }, 80);
  }
  function closeModal(fromHistory) {
    if (!modal.open && !modal.hasAttribute("open")) return;
    track("popup_close", { step: modal.getAttribute("data-step"), booked: LS.getItem("ssg_booked") === "1", via: fromHistory ? "back" : "close" });
    if (modal.close) modal.close(); else { modal.removeAttribute("open"); modal.classList.remove("no-dialog"); }
    document.documentElement.style.overflow = "";
    if (historyPushed) {
      historyPushed = false;
      if (!fromHistory) { try { history.back(); } catch (e) {} }
    }
  }
  modal.addEventListener("close", function () { document.documentElement.style.overflow = ""; });
  modal.addEventListener("cancel", function (e) { e.preventDefault(); closeModal(false); });
  $("#m-close").addEventListener("click", function () { closeModal(false); });
  addEventListener("popstate", function () { if (historyPushed) closeModal(true); });
  // coming back to /grow from the thank-you page (back button): don't show a stale "booked" popup
  addEventListener("pageshow", function (e) {
    if (e.persisted && LS.getItem("ssg_booked") === "1" && (modal.open || modal.hasAttribute("open"))) {
      historyPushed = false;
      if (modal.close) modal.close(); else modal.removeAttribute("open");
      document.documentElement.style.overflow = "";
    }
  });

  // step 2: two quick questions (company website required, what they want to automate optional)
  var bizInput = form2.elements.website, weekInput = form2.elements.automate_first;
  function collectAnswers() {
    return { website: bizInput.value.trim(), automate_first: weekInput.value.trim() };
  }
  function restoreAnswers(a) {
    if (!a) return;
    if (a.website || a.business) bizInput.value = a.website || a.business;
    if (a.automate_first) weekInput.value = a.automate_first;
  }
  // finished answers, or a half-finished draft from a popup they closed
  restoreAnswers(answers || readJSON(LS, "ssg_q_draft"));

  [bizInput, weekInput].forEach(function (inp) {
    inp.addEventListener("input", function () {
      if (inp === bizInput && bizInput.value.trim().length >= 3) { setErr(bizInput, $("#q-website-err"), false); $("#q-err").classList.remove("on"); }
      writeJSON(LS, "ssg_q_draft", collectAnswers());
    });
    inp.addEventListener("change", function () { track("field_filled", { form: "questions", field: inp.name }); });
  });
  form2.addEventListener("submit", function (e) {
    e.preventDefault();
    var bad = bizInput.value.trim().length < 3;
    setErr(bizInput, $("#q-website-err"), bad);
    $("#q-err").classList.toggle("on", bad);
    if (bad) {
      track("form_error", { form: "questions", fields: "website" });
      bizInput.focus();
      return;
    }
    answers = collectAnswers();
    writeJSON(LS, "ssg_answers", answers);
    LS.removeItem("ssg_q_draft");
    track("apply_step2", { form: "questions" }, Object.assign({ status: "Qualified", qualified_at: nowISO() }, answers));
    setStep(3);
  });

  // step 3: Calendly, inside the popup
  function calSource() { return Object.assign({}, first, last); }
  function fallbackUrl() {
    var src = calSource(), q = [];
    if (contact.name) q.push("name=" + encodeURIComponent(contact.name));
    if (contact.email) q.push("email=" + encodeURIComponent(contact.email));
    ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"].forEach(function (k) { if (src[k]) q.push(k + "=" + encodeURIComponent(src[k])); });
    return CONFIG.calendly + (q.length ? "?" + q.join("&") : "");
  }
  function showCalFallback(reason) {
    calFrame.innerHTML = '<div class="cal-loading"><a class="g-btn" href="' + esc(fallbackUrl()) + '" target="_blank" rel="noopener" data-track="calendly_fallback">Open the calendar &rarr;</a></div>';
    track(reason, {});
    calState = "error";
  }
  var calState = "none", calTimer = null;
  function initCal() {
    calNeedsInit = false;
    calFrame.innerHTML = "";
    var src = calSource(), u = {};
    if (src.utm_source) u.utmSource = src.utm_source;
    if (src.utm_medium) u.utmMedium = src.utm_medium;
    if (src.utm_campaign) u.utmCampaign = src.utm_campaign;
    if (src.utm_content) u.utmContent = src.utm_content;
    if (src.utm_term) u.utmTerm = src.utm_term;
    window.Calendly.initInlineWidget({
      // the popup already says who and how long, so Calendly's own header is hidden to show the calendar straight away
      url: CONFIG.calendly + "?hide_event_type_details=1&hide_gdpr_banner=1&primary_color=00b3d4",
      parentElement: calFrame,
      prefill: { name: contact.name || "", firstName: contact.first || "", lastName: contact.last || "", email: contact.email || "" },
      utm: u
    });
  }
  function loadCalendly() {
    var alt = $(".cal-alt a", pane3);
    if (alt) alt.href = fallbackUrl();
    if (calState === "ready") { if (calNeedsInit) initCal(); return; }
    if (calState === "loading") return;
    calState = "loading";
    calFrame.innerHTML = '<div class="cal-loading">Loading calendar…</div>';
    var s = document.createElement("script");
    s.src = "https://assets.calendly.com/assets/external/widget.js";
    s.async = true;
    calTimer = setTimeout(function () { if (calState === "loading") showCalFallback("calendly_timeout"); }, 12000);
    s.onload = function () {
      clearTimeout(calTimer);
      if (!window.Calendly || !window.Calendly.initInlineWidget) return showCalFallback("calendly_error");
      calState = "ready";
      initCal();
    };
    s.onerror = function () { clearTimeout(calTimer); showCalFallback("calendly_error"); };
    document.head.appendChild(s);
  }
  // if the script failed, reopening step 3 tries again
  modal.addEventListener("close", function () { if (calState === "error") calState = "none"; });

  window.addEventListener("message", function (e) {
    var host = "";
    try { host = new URL(e.origin).hostname; } catch (x) { return; }
    if (!/(^|\.)calendly\.com$/.test(host)) return;
    var ev = e.data && e.data.event;
    if (typeof ev !== "string" || ev.indexOf("calendly.") !== 0) return;
    if (ev === "calendly.event_type_viewed") track("calendar_view", {});
    else if (ev === "calendly.date_and_time_selected") track("calendar_time_picked", {});
    else if (ev === "calendly.event_scheduled") {
      if (LS.getItem("ssg_booked") === "1" && SS.getItem("ssg_booked_now") === "1") return;
      var pl = e.data.payload || {};
      var evUri = (pl.event && pl.event.uri) || "", invUri = (pl.invitee && pl.invitee.uri) || "";
      LS.setItem("ssg_booked", "1");
      SS.setItem("ssg_booked_now", "1");
      track("call_booked", { calendly_event: evUri, calendly_invitee: invUri },
        { status: "Booked", booked_at: nowISO(), calendly_event: evUri, calendly_invitee: invUri });
      var altP = $(".cal-alt", pane3);
      altP.innerHTML = 'You\'re booked. Taking you to the next step… <a href="' + CONFIG.thankYou + '">Continue</a>';
      setTimeout(function () { flush(true); location.href = CONFIG.thankYou; }, 1400);
    }
  });

  // in-page links to the form: scroll, then put the cursor in the first empty field
  $$('a[href="#apply"]').forEach(function (a) {
    a.addEventListener("click", function () {
      setTimeout(function () {
        var empty = $$("input:not(.hp)", form1).filter(function (i) { return !i.value; })[0];
        if (empty) empty.focus({ preventScroll: true });
      }, 600);
    });
  });

  // mobile sticky button: only when neither the hero nor the form is on screen
  var sticky = $("#sticky-cta");
  if (sticky && "IntersectionObserver" in window) {
    var vis = {};
    var so = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) { vis[en.target.className] = en.isIntersecting; });
      var anyVisible = Object.keys(vis).some(function (k) { return vis[k]; });
      sticky.classList.toggle("on", !anyVisible);
    }, { threshold: 0, rootMargin: "-20% 0px -20% 0px" });
    [$(".g-hero"), $(".g-apply"), $(".g-close")].forEach(function (el) { if (el) so.observe(el); });
  }
})();
