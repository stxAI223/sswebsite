/* SS Growth Automation: booking funnel + tracking (/grow, /grow/thank-you).
   Every step is sent to CONFIG.endpoint as JSON (one event per request).
   The endpoint is the Google Sheet web app in funnel-setup/leads-sheet.gs,
   but anything that accepts a POST works (an n8n or Zapier webhook, for example). */
(function () {
  "use strict";

  var CONFIG = {
    // Paste the Apps Script web app URL here (ends in /exec). Empty = nothing is sent, events only go to the console.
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

  function deviceType() {
    var w = Math.min(screen.width, screen.height);
    if (/Mobi|Android|iPhone/i.test(navigator.userAgent) || w < 500) return "mobile";
    if (/iPad|Tablet/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && w < 1100)) return "tablet";
    return "desktop";
  }
  var DEVICE = deviceType();

  /* ---------- sending ---------- */
  function send(payload, leaving) {
    var body = JSON.stringify(payload);
    if (!CONFIG.endpoint) {
      (window.ssgEvents = window.ssgEvents || []).push(payload);
      if (window.console && console.debug) console.debug("[funnel]", payload.event, payload);
      return;
    }
    if (leaving && navigator.sendBeacon) {
      try { if (navigator.sendBeacon(CONFIG.endpoint, new Blob([body], { type: "text/plain;charset=UTF-8" }))) return; } catch (e) {}
    }
    try {
      fetch(CONFIG.endpoint, { method: "POST", mode: "no-cors", credentials: "omit", keepalive: true, headers: { "Content-Type": "text/plain;charset=UTF-8" }, body: body });
    } catch (e) {}
  }

  // What we know about this person, attached to every update of their row in the Leads tab.
  function leadContext() {
    return {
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

  function track(event, data, lead, leaving) {
    var p = {
      event: event,
      ts: nowISO(),
      lead_id: LEAD_ID,
      session_id: SESSION_ID,
      page: PAGE,
      utm_source: last.utm_source || first.utm_source || "",
      utm_medium: last.utm_medium || first.utm_medium || "",
      utm_campaign: last.utm_campaign || first.utm_campaign || "",
      utm_content: last.utm_content || first.utm_content || "",
      ref: last.ref || first.ref || "",
      device: DEVICE,
      data: data || {}
    };
    if (lead) p.lead = Object.assign(leadContext(), lead);
    send(p, leaving);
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
      track("page_leave", { seconds_on_page: secondsOnPage(), max_scroll_pct: maxScroll, step: currentStep() }, null, true);
    } else {
      visibleSince = Date.now();
      track("page_return", { seconds_on_page: secondsOnPage() });
    }
  });

  if ("IntersectionObserver" in window) {
    var seen = {};
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        var name = en.target.getAttribute("data-section") || en.target.id;
        if (en.isIntersecting && !seen[name]) { seen[name] = 1; track("section_view", { section: name, seconds_on_page: secondsOnPage() }); }
      });
    }, { threshold: 0.35 });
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
      setTimeout(rej, 6000);
    });
    return ytReady;
  }
  function ytId(v) {
    v = (v || "").trim();
    var m = v.match(/(?:youtu\.be\/|v=|embed\/|shorts\/|live\/)([\w-]{11})/);
    return m ? m[1] : (/^[\w-]{11}$/.test(v) ? v : "");
  }

  function initVSL(el) {
    var id = ytId(el.getAttribute("data-youtube"));
    var name = el.getAttribute("data-vsl") || "video";
    if (!id) {
      el.classList.add("is-empty");
      el.innerHTML = '<div class="vsl-empty"><div class="vsl-play">' + PLAY + '</div><p>Video coming soon</p></div>';
      return;
    }
    var len = el.getAttribute("data-length");
    el.innerHTML = '<button class="vsl-poster" type="button" aria-label="Play video">' +
      '<span class="vsl-play">' + PLAY + "</span>" + (len ? '<span class="vsl-len">' + esc(len) + "</span>" : "") + "</button>";
    var poster = el.firstChild;
    var hi = new Image();
    hi.onload = function () { poster.style.backgroundImage = "url(" + (hi.naturalWidth > 200 ? hi.src : "https://i.ytimg.com/vi/" + id + "/hqdefault.jpg") + ")"; };
    hi.onerror = function () { poster.style.backgroundImage = "url(https://i.ytimg.com/vi/" + id + "/hqdefault.jpg)"; };
    hi.src = "https://i.ytimg.com/vi/" + id + "/maxresdefault.jpg";
    poster.addEventListener("click", function () { playVSL(el, id, name); }, { once: true });
  }

  function playVSL(el, id, name) {
    track("video_click", { video: name });
    var key = "ssg_vsl_" + name;
    var maxPct = parseInt(LS.getItem(key), 10) || 0, marks = {}, watched = 0, timer = null, started = false, player;
    var holder = document.createElement("div");
    el.innerHTML = "";
    el.appendChild(holder);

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
          onReady: function (e) { try { e.target.playVideo(); } catch (x) {} },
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
  $$(".vsl[data-vsl]").forEach(initVSL);

  /* ---------- thank-you page personalisation ---------- */
  var fname = SS.getItem("ssg_first_name") || (readJSON(LS, "ssg_contact") || {}).first || "";
  if (fname) $$("[data-first-name]").forEach(function (n) { n.textContent = fname; n.parentNode.hidden = false; });

  /* ---------- the application ---------- */
  var form1 = $("#apply-form");
  var modal = $("#apply-modal");
  function currentStep() { return modal && modal.open ? modal.getAttribute("data-step") : (form1 ? "1" : "-"); }
  if (!form1 || !modal) return;

  var form2 = $("#pane-2"), pane3 = $("#pane-3"), calFrame = $("#cal-frame");
  var contact = readJSON(LS, "ssg_contact") || {};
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
  form1.addEventListener("focusin", function () { if (!started1) { started1 = true; track("form_start", { form: "apply" }); } });
  $$("input", form1).forEach(function (inp) {
    inp.addEventListener("change", function () { if (inp.value.trim() && inp.name !== "company_url") track("field_filled", { form: "apply", field: inp.name }); });
  });

  form1.addEventListener("submit", function (e) {
    e.preventDefault();
    if (form1.elements.company_url.value) return; // bot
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
    contact = { name: full, first: full.split(" ")[0], last: full.split(" ").slice(1).join(" "), email: email.value.trim().toLowerCase(), phone: phone.value.trim() };
    writeJSON(LS, "ssg_contact", contact);
    SS.setItem("ssg_first_name", contact.first);
    track("apply_step1", { form: "apply" }, { status: "Applied", name: contact.name, email: contact.email, phone: contact.phone, applied_at: nowISO() });
    openModal(answers ? 3 : 2);
  });

  function setStep(n) {
    modal.setAttribute("data-step", String(n));
    $("#m-count").textContent = "Step " + n + " of 3";
    $$(".m-steps i", modal).forEach(function (i, idx) { i.classList.toggle("on", idx < n); });
    form2.hidden = n !== 2;
    pane3.hidden = n !== 3;
    if (n === 3) loadCalendly();
  }
  function openModal(step) {
    setStep(step);
    if (modal.showModal) { if (!modal.open) modal.showModal(); } else modal.setAttribute("open", "");
    document.documentElement.style.overflow = "hidden";
    track("popup_open", { step: step });
    if (step === 2) setTimeout(function () { var w = $("#q-website"); if (!w.value) w.focus(); }, 80);
  }
  function closeModal() {
    track("popup_close", { step: modal.getAttribute("data-step"), booked: LS.getItem("ssg_booked") === "1" });
    if (modal.close) modal.close(); else modal.removeAttribute("open");
  }
  modal.addEventListener("close", function () { document.documentElement.style.overflow = ""; });
  modal.addEventListener("cancel", function (e) { e.preventDefault(); closeModal(); });
  $("#m-close").addEventListener("click", closeModal);

  // step 2: qualifying questions
  if (answers) {
    if (answers.website) form2.elements.website.value = answers.website;
    if (answers.offer) form2.elements.offer.value = answers.offer;
    ["revenue", "deal_size", "timeline"].forEach(function (k) {
      var r = $$('input[name="' + k + '"]', form2).filter(function (i) { return i.value === answers[k]; })[0];
      if (r) r.checked = true;
    });
    (answers.lead_sources || "").split(", ").forEach(function (v) {
      var c = $$('input[name="lead_sources"]', form2).filter(function (i) { return i.value === v; })[0];
      if (c) c.checked = true;
    });
  }
  $$("input", form2).forEach(function (inp) {
    inp.addEventListener("change", function () {
      var q = inp.closest(".q"); if (q) q.classList.remove("bad");
      if (!$(".q.bad", form2)) $("#q-err").classList.remove("on");
      track("field_filled", { form: "questions", field: inp.name, value: inp.type === "text" ? undefined : inp.value });
    });
  });
  form2.addEventListener("submit", function (e) {
    e.preventDefault();
    var site = form2.elements.website;
    var badSite = site.value.trim().length < 3;
    setErr(site, $("#q-website-err"), badSite);
    var missing = [];
    $$(".q[data-required]", form2).forEach(function (q) {
      var ok = !!$("input:checked", q);
      q.classList.toggle("bad", !ok);
      if (!ok) missing.push(q.getAttribute("data-name"));
    });
    $("#q-err").classList.toggle("on", missing.length > 0);
    if (badSite || missing.length) {
      track("form_error", { form: "questions", fields: (badSite ? ["website"] : []).concat(missing).join(",") });
      if (badSite) site.focus();
      return;
    }
    function val(n) { var c = $('input[name="' + n + '"]:checked', form2); return c ? c.value : ""; }
    answers = {
      website: site.value.trim(),
      offer: form2.elements.offer.value.trim(),
      revenue: val("revenue"),
      deal_size: val("deal_size"),
      lead_sources: $$('input[name="lead_sources"]:checked', form2).map(function (c) { return c.value; }).join(", "),
      timeline: val("timeline")
    };
    writeJSON(LS, "ssg_answers", answers);
    track("apply_step2", { form: "questions" }, Object.assign({ status: "Qualified", qualified_at: nowISO() }, answers));
    setStep(3);
  });

  // step 3: Calendly, inside the popup
  var calLoaded = false;
  function loadCalendly() {
    if (calLoaded) return;
    calLoaded = true;
    var s = document.createElement("script");
    s.src = "https://assets.calendly.com/assets/external/widget.js";
    s.async = true;
    s.onload = function () {
      calFrame.innerHTML = "";
      var u = {};
      var src = Object.assign({}, first, last);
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
    };
    s.onerror = function () {
      calFrame.innerHTML = '<div class="cal-loading"><a class="g-btn" href="' + CONFIG.calendly + '" target="_blank" rel="noopener">Open the calendar &rarr;</a></div>';
      track("calendly_error", {});
    };
    document.head.appendChild(s);
  }

  window.addEventListener("message", function (e) {
    var host = "";
    try { host = new URL(e.origin).hostname; } catch (x) { return; }
    if (!/(^|\.)calendly\.com$/.test(host)) return;
    var ev = e.data && e.data.event;
    if (typeof ev !== "string" || ev.indexOf("calendly.") !== 0) return;
    if (ev === "calendly.event_type_viewed") track("calendar_view", {});
    else if (ev === "calendly.date_and_time_selected") track("calendar_time_picked", {});
    else if (ev === "calendly.event_scheduled") {
      var pl = e.data.payload || {};
      var evUri = (pl.event && pl.event.uri) || "", invUri = (pl.invitee && pl.invitee.uri) || "";
      LS.setItem("ssg_booked", "1");
      track("call_booked", { calendly_event: evUri, calendly_invitee: invUri },
        Object.assign({ status: "Booked", booked_at: nowISO(), calendly_event: evUri, calendly_invitee: invUri }, contact.email ? { email: contact.email } : {}));
      $(".cal-alt", pane3).textContent = "You're booked. Taking you to the next step…";
      setTimeout(function () { location.href = CONFIG.thankYou; }, 1400);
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
