/* Study Helper keeps profile data in localStorage and study files in IndexedDB. */
(() => {
  "use strict";

  const STORAGE_KEY = "kronodeck:data:v2";
  const LEGACY_STORAGE_KEY = "studyflow:data:v1";
  const DB_NAME = "studyflow-materials";
  const DB_VERSION = 1;
  const COURSE_COLORS = ["#7C9A7E", "#A7B895", "#D59A72", "#C87975", "#7396A0", "#8C83A8"];
  const NOTE_COLORS = ["sage", "cream", "butter", "rose", "sky"];
  const LEGACY_NOTE_COLORS = { yellow: "butter", pink: "rose", blue: "sky", green: "sage", lavender: "cream" };
  const FILE_TYPES = {
    pdf: { label: "PDF", mime: "application/pdf", preview: true },
    doc: { label: "DOC", mime: "application/msword" },
    docx: { label: "DOCX", mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" },
    ppt: { label: "PPT", mime: "application/vnd.ms-powerpoint" },
    pptx: { label: "PPTX", mime: "application/vnd.openxmlformats-officedocument.presentationml.presentation" },
    jpg: { label: "JPG", mime: "image/jpeg", preview: true },
    jpeg: { label: "JPG", mime: "image/jpeg", preview: true },
    png: { label: "PNG", mime: "image/png", preview: true },
    webp: { label: "WEBP", mime: "image/webp", preview: true }
  };
  const FILE_ACCEPT = ".pdf,.doc,.docx,.ppt,.pptx,.jpg,.jpeg,.png,.webp";
  const $ = (selector, root = document) => root.querySelector(selector);
  const page = $("#page-content");
  let state = loadState();
  let currentView = "dashboard";
  let courseTab = "overview";
  let activeCourseId = null;
  let pdfObjectUrl = null;
  let dbPromise;
  let deferredInstallPrompt = null;
  let timerInterval = null;
  let timerSeconds = (state.focusDuration || 25) * 60;
  let timerRunning = false;
  let timerDeadline = 0;
  let timerProfileId = null;
  let timerCourseId = "";
  let showRevisionOnly = false;
  let materialQuery = "";
  let materialTypeFilter = "";
  let lastRenderedDate = dateKey();
  let noteRotationPaused = false;
  let pinnedNoteId = "";
  let floatingNoteId = "";
  let noteWidgetMinimized = false;
  let profilePhotoSource = "";
  let profilePhotoDataUrl = "";
  let photoRenderSequence = 0;

  function uid() {
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
  }

  function newProfile(name = "Student", term = "My semester") {
    return { id: uid(), name, term, photoDataUrl: "", motivation: "You don't have to be perfect. Just keep showing up.", courses: [], notes: [], dailyPlans: {}, studyDays: [], recentFiles: [], focusMinutes: 0 };
  }

  function loadState() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || localStorage.getItem(LEGACY_STORAGE_KEY) || "null");
      if (saved && Array.isArray(saved.profiles) && saved.profiles.length) {
        const profiles = saved.profiles.map((profile) => ({
          ...profile,
          dailyPlans: profile.dailyPlans && typeof profile.dailyPlans === "object" ? profile.dailyPlans : {},
          studyDays: Array.isArray(profile.studyDays) ? profile.studyDays : [],
          recentFiles: Array.isArray(profile.recentFiles) ? profile.recentFiles : [],
          focusMinutes: Number.isFinite(profile.focusMinutes) ? profile.focusMinutes : 0,
          photoDataUrl: validProfilePhoto(profile.photoDataUrl),
          courses: Array.isArray(profile.courses) ? profile.courses.map((course) => {
            const normalized = {
              ...course,
              deadlines: Array.isArray(course.deadlines) ? course.deadlines : (course.examDate ? [{ id: uid(), title: "Exam", date: course.examDate, type: "exam" }] : []),
              topics: Array.isArray(course.topics) ? course.topics.map((topic) => ({ ...topic, needsRevision: Boolean(topic.needsRevision) })) : [],
              units: Array.isArray(course.units) ? course.units : [],
              shortNotes: typeof course.shortNotes === "string" ? sanitizeRichHtml(course.shortNotes) : "",
              materials: Array.isArray(course.materials) ? course.materials.map((material) => ({
                ...material,
                fileType: isSupportedExtension(material.fileType) ? material.fileType : fileExtension(material),
                fileName: material.fileName || `${material.name || "study-material"}.${fileExtension(material)}`,
                bookmarks: Array.isArray(material.bookmarks) ? material.bookmarks : [],
                summary: typeof material.summary === "string" ? material.summary : "",
                annotated: Boolean(material.annotated)
              })) : []
            };
            ensureCourseUnits(normalized);
            return normalized;
          }) : [],
          notes: Array.isArray(profile.notes) ? profile.notes.map((note) => ({ ...note, color: NOTE_COLORS.includes(note.color) ? note.color : (LEGACY_NOTE_COLORS[note.color] || "butter") })) : []
        }));
        return {
          profiles,
          activeProfileId: profiles.some((p) => p.id === saved.activeProfileId) ? saved.activeProfileId : profiles[0].id,
          dark: Boolean(saved.dark),
          clock24: Boolean(saved.clock24),
          workspaceTitle: typeof saved.workspaceTitle === "string" && saved.workspaceTitle.trim() && saved.workspaceTitle.trim() !== "KronoDeck" ? saved.workspaceTitle.trim() : "",
          focusDuration: [15, 25, 45, 60].includes(saved.focusDuration) ? saved.focusDuration : 25
        };
      }
    } catch (error) {
      console.error("Could not read saved Study Helper data.", error);
    }
    const profile = newProfile();
    return { profiles: [profile], activeProfileId: profile.id, dark: false, clock24: false, workspaceTitle: "", focusDuration: 25 };
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (error) {
      showToast("Couldn't save changes. Your browser storage may be full.", true);
      console.error("Could not save Study Helper data.", error);
    }
    updateShell();
  }

  function activeProfile() {
    return state.profiles.find((profile) => profile.id === state.activeProfileId) || state.profiles[0];
  }

  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
  }

  function validProfilePhoto(value) {
    return typeof value === "string" && /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/.test(value) ? value : "";
  }

  function ensureCourseUnits(course) {
    if (!Array.isArray(course.topics)) course.topics = [];
    if (!Array.isArray(course.units)) course.units = [];
    course.units = course.units.map((unit, index) => ({
      ...unit,
      id: typeof unit.id === "string" && unit.id ? unit.id : uid(),
      title: typeof unit.title === "string" && unit.title.trim() ? unit.title : `Unit ${index + 1}`,
      done: Boolean(unit.done),
      notes: Array.isArray(unit.notes) ? unit.notes.map((value) => {
        const note = value && typeof value === "object" ? value : { text: String(value || "") };
        const sanitized = typeof note.html === "string" ? sanitizeRichHtml(note.html) : "";
        const html = stripHtml(sanitized).trim() ? sanitized : `<p>${escapeHtml(String(note.text || ""))}</p>`;
        return { ...note, id: typeof note.id === "string" && note.id ? note.id : uid(), html };
      }) : []
    }));
    const legacyHtml = sanitizeRichHtml(course.shortNotes || "");
    if (!course.units.length && (course.topics.length || stripHtml(legacyHtml).trim())) course.units.push({ id: uid(), title: "Unit 1", done: false, notes: [] });
    course.topics.forEach((topic) => {
      if (!course.units.some((unit) => unit.id === topic.unitId)) topic.unitId = course.units[0]?.id || "";
    });
    const hasSavedUnitNote = course.units.some((unit) => unit.notes.some((note) => stripHtml(note.html).trim()));
    if (stripHtml(legacyHtml).trim() && !hasSavedUnitNote) {
      course.units[0].notes.push({ id: uid(), html: legacyHtml, createdAt: new Date().toISOString() });
    }
    course.shortNotes = "";
  }

  function sanitizeRichHtml(html) {
    const parsed = new DOMParser().parseFromString(String(html || ""), "text/html");
    const allowed = new Set(["P", "DIV", "BR", "B", "STRONG", "I", "EM", "U", "UL", "OL", "LI", "H2", "H3", "BLOCKQUOTE", "MARK"]);
    function clean(node) {
      if (node.nodeType === Node.TEXT_NODE) return document.createTextNode(node.textContent || "");
      if (node.nodeType !== Node.ELEMENT_NODE) return document.createDocumentFragment();
      const tag = node.tagName;
      const highlighted = Boolean(node.style.backgroundColor);
      const fragment = document.createDocumentFragment();
      Array.from(node.childNodes).forEach((child) => fragment.append(clean(child)));
      if (!allowed.has(tag)) {
        if (highlighted) {
          const mark = document.createElement("mark");
          mark.append(fragment);
          return mark;
        }
        return fragment;
      }
      const cleanElement = document.createElement(tag.toLowerCase());
      cleanElement.append(fragment);
      if (highlighted && tag !== "MARK") {
        const mark = document.createElement("mark");
        mark.append(cleanElement);
        return mark;
      }
      return cleanElement;
    }
    const container = document.createElement("div");
    Array.from(parsed.body.childNodes).forEach((node) => container.append(clean(node)));
    return container.innerHTML;
  }

  function courseProgress(course) {
    const units = Array.isArray(course.units) ? course.units : [];
    if (!units.length) return 0;
    const earnedUnitWeights = units.reduce((total, unit) => {
      const topics = course.topics.filter((topic) => topic.unitId === unit.id);
      if (!topics.length) return total + (unit.done ? 1 : 0);
      return total + topics.filter((topic) => topic.done).length / topics.length;
    }, 0);
    return Math.round(earnedUnitWeights / units.length * 100);
  }

  function unitIsComplete(course, unit) {
    const topics = course.topics.filter((topic) => topic.unitId === unit.id);
    return topics.length ? topics.every((topic) => topic.done) : Boolean(unit.done);
  }

  function overallProgress(profile = activeProfile()) {
    if (!profile.courses.length) return 0;
    return Math.round(profile.courses.reduce((total, course) => total + courseProgress(course), 0) / profile.courses.length);
  }

  function updateShell() {
    const profile = activeProfile();
    $("#profile-name").textContent = profile.name;
    $("#profile-term").textContent = profile.term;
    const initial = (profile.name || "S").trim().charAt(0).toUpperCase();
    $("#profile-avatar").innerHTML = profilePhotoMarkup(profile.photoDataUrl, initial);
    $("#top-avatar").innerHTML = profilePhotoMarkup(profile.photoDataUrl, initial);
    $("#course-count").textContent = profile.courses.length;
    $("#brand-title").textContent = "Study Helper";
    $("#brand-tag").textContent = state.workspaceTitle || "";
    $("#brand-tag").hidden = !state.workspaceTitle;
    $("#header-brand-title").textContent = "Study Helper";
    document.title = `Study Helper${state.workspaceTitle ? ` · ${state.workspaceTitle}` : ""} — Your study space`;
    $("#today-label").textContent = new Intl.DateTimeFormat(undefined, { weekday: "long", month: "short", day: "numeric" }).format(new Date());
    document.body.classList.toggle("dark", state.dark);
    document.body.classList.toggle("sage-view", currentView !== "dashboard" && !state.dark);
    $("#theme-label").textContent = state.dark ? "Light mode" : "Dark mode";
    $("#theme-icon").textContent = state.dark ? "☼" : "☾";
    $("#top-theme").textContent = state.dark ? "☾" : "☼";
    $("#clock-format").textContent = state.clock24 ? "24h" : "12h";
    $("#clock-format").setAttribute("aria-label", `Switch to ${state.clock24 ? "12" : "24"}-hour time`);
    renderFloatingNote();
    document.querySelectorAll(".nav-link").forEach((link) => link.classList.toggle("active", link.dataset.view === currentView || (currentView === "course-detail" && link.dataset.view === "courses")));
  }

  function profilePhotoMarkup(photoDataUrl, fallback) {
    const photo = validProfilePhoto(photoDataUrl);
    return photo ? `<img class="profile-photo" src="${escapeHtml(photo)}" alt="">` : escapeHtml(fallback);
  }

  function noteHtmlMarkup(note) {
    if (typeof note.html === "string") return sanitizeRichHtml(note.html);
    return `<p>${escapeHtml(String(note.text || "")).replace(/\n/g, "<br>")}</p>`;
  }

  function shortNoteText(note) {
    return stripHtml(noteHtmlMarkup(note)).trim();
  }

  function noteEntries(profile = activeProfile()) {
    const courseNotes = profile.courses.flatMap((course) => course.units.flatMap((unit) => unit.notes.map((note) => {
      const html = noteHtmlMarkup(note);
      const text = stripHtml(html).trim();
      return text ? { id: `course:${course.id}:${note.id}`, source: `${course.name} · ${unit.title}`, text, html } : null;
    }).filter(Boolean)));
    const stickyNotes = profile.notes.map((note) => {
      const text = String(note.text || "").trim();
      return text ? { id: `sticky:${note.id}`, source: "Sticky note", text, html: `<p>${escapeHtml(text).replace(/\n/g, "<br>")}</p>` } : null;
    }).filter(Boolean);
    return [...courseNotes, ...stickyNotes];
  }

  function stripHtml(html) {
    const parsed = new DOMParser().parseFromString(String(html || ""), "text/html");
    return parsed.body.textContent || "";
  }

  function renderFloatingNote() {
    const widget = $("#floating-note");
    if (!widget) return;
    const entries = noteEntries();
    const entry = entries.find((item) => item.id === (pinnedNoteId || floatingNoteId));
    if (pinnedNoteId && !entry) pinnedNoteId = "";
    if (!entry) {
      const first = entries[0];
      floatingNoteId = first ? first.id : "";
      $("#floating-note-source").textContent = first ? first.source : "";
      $("#floating-note-content").innerHTML = first ? first.html : "Your saved notes will appear here.";
      widget.classList.toggle("is-empty", !first);
    } else {
      floatingNoteId = entry.id;
      $("#floating-note-source").textContent = entry.source;
      $("#floating-note-content").innerHTML = entry.html;
      widget.classList.remove("is-empty");
    }
    widget.classList.toggle("is-minimized", noteWidgetMinimized);
    widget.setAttribute("aria-expanded", String(!noteWidgetMinimized));
    const pauseButton = $('[data-note-widget="pause"]', widget);
    const pinButton = $('[data-note-widget="pin"]', widget);
    const minimizeButton = $('[data-note-widget="minimize"]', widget);
    if (pauseButton) pauseButton.textContent = noteRotationPaused ? "Resume" : "Pause";
    if (pinButton) {
      pinButton.textContent = pinnedNoteId ? "Unpin" : "Pin";
      pinButton.setAttribute("aria-pressed", String(Boolean(pinnedNoteId)));
    }
    if (minimizeButton) {
      minimizeButton.textContent = noteWidgetMinimized ? "+" : "−";
      minimizeButton.setAttribute("aria-label", noteWidgetMinimized ? "Expand note" : "Minimize note");
    }
  }

  function rotateFloatingNote() {
    const entries = noteEntries();
    if (!entries.length) { floatingNoteId = ""; renderFloatingNote(); return; }
    const choices = entries.filter((entry) => entry.id !== floatingNoteId);
    const pool = choices.length ? choices : entries;
    floatingNoteId = pool[Math.floor(Math.random() * pool.length)].id;
    pinnedNoteId = "";
    renderFloatingNote();
  }

  function showToast(message, error = false) {
    const toast = document.createElement("div");
    toast.className = `toast${error ? " error" : ""}`;
    toast.textContent = message;
    $("#toast-region").append(toast);
    window.setTimeout(() => toast.remove(), 3200);
  }

  function setView(view) {
    currentView = view;
    if (view !== "course-detail") activeCourseId = null;
    updateShell();
    render();
    $("#sidebar").classList.remove("mobile-open");
    $("#sidebar-scrim").classList.remove("open");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function progressBar(pct, color) {
    return `<div class="progress-track"><div class="progress-fill" style="width:${pct}%;background:${escapeHtml(color)}"></div></div>`;
  }

  function courseCard(course) {
    const pct = courseProgress(course);
    const completedUnits = course.units.filter((unit) => unitIsComplete(course, unit)).length;
    return `<article class="course-card" data-course="${escapeHtml(course.id)}" tabindex="0" role="button" aria-label="Open ${escapeHtml(course.name)}">
      <span class="card-chevron">↗</span><div class="course-top"><span class="course-dot" style="background:${escapeHtml(course.color)}"></span><div><div class="course-title">${escapeHtml(course.name)}</div><div class="course-term">${escapeHtml(course.term || activeProfile().term)}</div></div></div>
      <div class="course-percent">${pct}<small>% complete</small></div>${progressBar(pct, course.color)}
      <div class="course-foot"><span>${100 - pct}% remaining</span><span>${course.units.length ? `${completedUnits}/${course.units.length} units complete` : "No units yet"}</span></div></article>`;
  }

  function alertsMarkup(profile) {
    const alerts = [];
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    profile.courses.forEach((course) => {
      const pctLeft = 100 - courseProgress(course);
      if (course.topics.length && pctLeft >= 70) alerts.push({ urgent: pctLeft >= 85, icon: "◷", title: `${course.name}: ${pctLeft}% remaining`, body: "A little focused time today can make a big difference." });
      const deadlines = course.deadlines?.length ? course.deadlines : (course.examDate ? [{ title: "Exam", date: course.examDate, type: "exam" }] : []);
      deadlines.forEach((deadline) => {
        const due = new Date(`${deadline.date}T00:00:00`);
        const days = Math.ceil((due - today) / 86400000);
        if (days >= 0 && days <= 14) {
          const label = deadline.type === "exam" ? "exam" : deadline.type || "deadline";
          alerts.push({ urgent: days <= 3, icon: "⚑", title: days === 0 ? `${course.name} ${label} is today` : `${course.name} ${label} in ${days} day${days === 1 ? "" : "s"}`, body: `${deadline.title} · ${pctLeft}% of this course remains.` });
        }
      });
    });
    if (!profile.courses.length) return `<div class="quiet-state">Add a course to get personalized progress reminders here.</div>`;
    if (!alerts.length) {
      const pctLeft = 100 - overallProgress(profile);
      return `<div class="quiet-state">${profile.courses.some((course) => course.units.length) ? `You're building good momentum — ${pctLeft}% of your tracked syllabus remains.` : "Add syllabus units to start receiving smart progress reminders."}</div>`;
    }
    return `<div class="alert-stack">${alerts.slice(0, 4).map((alert) => `<div class="smart-alert${alert.urgent ? " urgent" : ""}"><span class="alert-icon">${alert.icon}</span><div class="alert-copy"><strong>${escapeHtml(alert.title)}</strong><span>${escapeHtml(alert.body)}</span></div></div>`).join("")}</div>`;
  }

  function dateKey(date = new Date()) {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  }

  function todaysPlan(profile = activeProfile()) {
    if (!profile.dailyPlans || typeof profile.dailyPlans !== "object") profile.dailyPlans = {};
    if (!profile.dailyPlans[dateKey()]) profile.dailyPlans[dateKey()] = { items: [] };
    return profile.dailyPlans[dateKey()];
  }

  function recordStudyDay(profile = activeProfile()) {
    if (!Array.isArray(profile.studyDays)) profile.studyDays = [];
    const today = dateKey();
    if (!profile.studyDays.includes(today)) profile.studyDays.push(today);
  }

  function currentStreak(profile = activeProfile()) {
    const days = new Set(profile.studyDays || []);
    const cursor = new Date();
    cursor.setHours(0, 0, 0, 0);
    if (!days.has(dateKey(cursor))) cursor.setDate(cursor.getDate() - 1);
    let streak = 0;
    while (days.has(dateKey(cursor))) {
      streak += 1;
      cursor.setDate(cursor.getDate() - 1);
    }
    return streak;
  }

  function renderDailyPlan(profile = activeProfile()) {
    const plan = todaysPlan(profile);
    const total = plan.items.length;
    const done = plan.items.filter((item) => item.done).length;
    const percent = total ? Math.round(done / total * 100) : 0;
    const items = total ? `<div class="plan-list">${plan.items.map((item) => `<div class="plan-item${item.done ? " is-done" : ""}"><input type="checkbox" class="topic-check" data-plan-toggle="${escapeHtml(item.id)}" ${item.done ? "checked" : ""} aria-label="Complete ${escapeHtml(item.task)}"><span class="plan-subject">${escapeHtml(item.courseName || "Study")}</span><span class="plan-task">${escapeHtml(item.task)}</span>${item.topicId ? '<span class="plan-linked" title="Linked to syllabus">↗</span>' : ""}<button class="topic-delete" type="button" data-edit-plan="${escapeHtml(item.id)}" aria-label="Edit task">✎</button><button class="topic-delete" type="button" data-delete-plan="${escapeHtml(item.id)}" aria-label="Delete task">×</button></div>`).join("")}</div>` : `<div class="quiet-state">Your day is a blank page. Add one small task to get started.</div>`;
    return `<article class="panel daily-plan-panel"><div class="panel-heading"><div><h2>Today's plan</h2><span class="panel-subtitle">${escapeHtml(new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric" }).format(new Date()))}</span></div><button class="text-button" type="button" data-action="reset-plan" ${total ? "" : "disabled"}>Reset day</button></div>
      <div class="plan-summary"><div class="plan-percent">${percent}<small>% done today</small></div><span class="plan-count">${done} / ${total} tasks completed</span></div>${progressBar(percent, "#7162e8")}${items}<button class="secondary-btn add-plan-button" type="button" data-action="add-plan">＋ Add to today's plan</button></article>`;
  }

  function renderFocusWidget() {
    const profile = activeProfile();
    return `<article class="panel focus-widget"><div class="panel-heading"><div><h2>Focus session</h2><span class="panel-subtitle">A little focus goes a long way</span></div><span class="stat-icon orange">◷</span></div><div class="focus-widget-time mono" id="focus-widget-clock">${formatTimer(timerSeconds)}</div><div class="field"><label for="focus-course-widget">Study subject</label><select id="focus-course-widget"><option value="">Choose a course</option>${profile.courses.map((course) => `<option value="${escapeHtml(course.id)}" ${state.focusCourseId === course.id ? "selected" : ""}>${escapeHtml(course.name)}</option>`).join("")}</select></div><div class="focus-widget-actions"><button class="primary-btn" type="button" data-action="${timerRunning ? "pause-timer" : "start-timer"}">${timerRunning ? "Pause session" : "Start focusing"}</button><button class="text-button" type="button" data-view="focus">Full timer</button></div></article>`;
  }

  function formatTimer(seconds) {
    const safeSeconds = Math.max(0, Math.floor(seconds));
    return `${String(Math.floor(safeSeconds / 60)).padStart(2, "0")}:${String(safeSeconds % 60).padStart(2, "0")}`;
  }

  function renderFocus() {
    const profile = activeProfile();
    const duration = state.focusDuration || 25;
    const elapsed = Math.max(0, duration * 60 - timerSeconds);
    const progress = Math.min(100, Math.round(elapsed / (duration * 60) * 100));
    page.innerHTML = `<div class="page-heading"><div><div class="eyebrow">MAKE SPACE FOR DEEP WORK</div><h1>Focus timer</h1><p>One calm session at a time. Your focus streak is ${currentStreak(profile)} day${currentStreak(profile) === 1 ? "" : "s"}.</p></div></div>
      <section class="focus-layout"><article class="panel focus-main"><div class="focus-eyebrow">YOUR NEXT POMODORO</div><div class="focus-dial" style="--focus-progress:${progress}%"><div><div class="focus-clock mono" id="focus-clock">${formatTimer(timerSeconds)}</div><div class="focus-status" id="focus-status">${timerRunning ? "You're doing great. Stay with it." : "Ready when you are."}</div></div></div>
      <div class="focus-controls"><button class="primary-btn" type="button" data-action="${timerRunning ? "pause-timer" : "start-timer"}">${timerRunning ? "Ⅱ &nbsp; Pause" : "▶ &nbsp; Start focus"}</button><button class="secondary-btn" type="button" data-action="reset-timer">↺ &nbsp; Reset</button></div>
      <div class="focus-options"><div class="field"><label for="focus-duration">Session length</label><select id="focus-duration" ${timerRunning ? "disabled" : ""}>${[15, 25, 45, 60].map((minutes) => `<option value="${minutes}" ${minutes === duration ? "selected" : ""}>${minutes} minutes</option>`).join("")}</select></div><div class="field"><label for="focus-course">Study subject</label><select id="focus-course"><option value="">Choose a course</option>${profile.courses.map((course) => `<option value="${escapeHtml(course.id)}" ${state.focusCourseId === course.id ? "selected" : ""}>${escapeHtml(course.name)}</option>`).join("")}</select></div></div></article>
      <aside class="focus-aside"><article class="panel streak-card"><span class="streak-flame">✦</span><div class="streak-number mono">${currentStreak(profile)}</div><strong>day study streak</strong><p>Complete a task or focus session each day to keep your streak alive.</p></article><article class="panel focus-stats"><div class="eyebrow">YOUR FOCUS TOTAL</div><strong class="mono">${Math.floor((profile.focusMinutes || 0) / 60)}h ${(profile.focusMinutes || 0) % 60}m</strong><span>Time spent in completed sessions</span></article><div class="quiet-state">Choose a subject to associate your next session with your coursework.</div></aside></section>`;
  }

  function renderRecentlyOpened(profile) {
    const recent = (profile.recentFiles || []).slice(0, 6).map((entry) => {
      const course = profile.courses.find((item) => item.id === entry.courseId);
      const material = course?.materials.find((item) => item.id === entry.materialId);
      return course && material ? { course, material } : null;
    }).filter(Boolean);
    if (!recent.length) return "";
    return `<section class="recent-section"><div class="section-title-row"><h2>Recently opened</h2><span class="field-help">Your recent study materials</span></div><div class="recent-list">${recent.map(({ course, material }) => `<article class="recent-file"><span class="file-type-badge ${fileExtension(material)}">${fileTypeLabel(material)}</span><div class="recent-info"><strong>${escapeHtml(material.name)}</strong><small>${escapeHtml(course.name)}</small></div><button class="text-button" type="button" data-open-recent="${escapeHtml(material.id)}" data-course-id="${escapeHtml(course.id)}">Open →</button></article>`).join("")}</div></section>`;
  }

  function renderDashboard() {
    const profile = activeProfile();
    const totalUnits = profile.courses.reduce((total, course) => total + course.units.length, 0);
    const nextExam = profile.courses.filter((course) => course.examDate && new Date(`${course.examDate}T23:59:59`) >= new Date()).sort((a, b) => a.examDate.localeCompare(b.examDate))[0];
    page.innerHTML = `<div class="page-heading"><div><div class="eyebrow">YOUR STUDY SPACE</div><h1>Good ${getGreeting()}, ${escapeHtml(profile.name.split(/\s+/)[0])} <span aria-hidden="true">✦</span></h1><p>One step at a time. Here's how your learning is going.</p></div><button class="primary-btn" type="button" data-action="add-course"><span class="plus">＋</span> Add a course</button></div>
      <section class="stats-grid" aria-label="Study statistics">
        <article class="stat-card"><div><div class="stat-label">OVERALL PROGRESS</div><div class="stat-value">${overallProgress(profile)}%</div><div class="stat-sub">${profile.courses.length ? `Average across ${profile.courses.length} course${profile.courses.length === 1 ? "" : "s"} · ${totalUnits} syllabus unit${totalUnits === 1 ? "" : "s"}` : "Add a course to start tracking"}</div></div><span class="stat-icon">◉</span></article>
        <article class="stat-card"><div><div class="stat-label">ACTIVE COURSES</div><div class="stat-value">${profile.courses.length}</div><div class="stat-sub">${profile.courses.length ? "Keep your momentum going" : "Your journey starts here"}</div></div><span class="stat-icon green">▤</span></article>
        <article class="stat-card"><div><div class="stat-label">NEXT EXAM</div><div class="stat-value">${nextExam ? daysUntil(nextExam.examDate) : "—"}</div><div class="stat-sub">${nextExam ? escapeHtml(nextExam.name) : "No exam dates set"}</div></div><span class="stat-icon orange">♧</span></article>
      </section>
      <section class="dashboard-grid">
        <article class="panel"><div class="panel-heading"><h2>Your motivation</h2><span style="color:var(--purple);font-size:16px">✳</span></div><div class="motivation-box"><div class="motivation-kicker">A NOTE TO YOURSELF</div><div class="motivation-text">${escapeHtml(profile.motivation || "What keeps you going? Add a reminder for your future self.")}</div><button class="motivation-edit" type="button" data-action="edit-motivation">✎ &nbsp;Edit your note</button></div></article>
        <article class="panel"><div class="panel-heading"><h2>Smart reminders</h2><span style="font-size:15px">◷</span></div>${alertsMarkup(profile)}</article>
      </section>
      <section class="productivity-grid">${renderDailyPlan(profile)}${renderFocusWidget()}</section>
      <section class="dashboard-streak"><span class="streak-flame">✦</span><strong class="mono">${currentStreak(profile)}</strong><span>day${currentStreak(profile) === 1 ? "" : "s"} of showing up</span><button class="text-button" type="button" data-view="focus">See focus stats →</button></section>
      ${renderRecentlyOpened(profile)}
      <div class="section-title-row"><h2>Your courses</h2><button class="text-button" type="button" data-view="courses">See all courses →</button></div>
      ${profile.courses.length ? `<section class="course-grid">${profile.courses.slice(0, 3).map(courseCard).join("")}</section>` : `<div class="empty-state"><div class="empty-symbol">▤</div><h3>Your study space is ready</h3><p>Create your first course, add syllabus topics, and watch your progress take shape.</p><button class="primary-btn" type="button" data-action="add-course"><span class="plus">＋</span>Create your first course</button></div>`}`;
  }

  function getGreeting() {
    const hour = new Date().getHours();
    return hour < 12 ? "morning" : hour < 18 ? "afternoon" : "evening";
  }

  function daysUntil(dateString) {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const date = new Date(`${dateString}T00:00:00`);
    const days = Math.ceil((date - today) / 86400000);
    return days === 0 ? "Today" : `${days}d`;
  }

  function renderCourses() {
    const profile = activeProfile();
    page.innerHTML = `<div class="page-heading"><div><div class="eyebrow">${escapeHtml(profile.term)}</div><h1>My courses</h1><p>Keep every subject and syllabus in one place.</p></div><button class="primary-btn" type="button" data-action="add-course"><span class="plus">＋</span> Add a course</button></div>
      ${profile.courses.length ? `<section class="course-grid">${profile.courses.map(courseCard).join("")}</section>` : `<div class="empty-state"><div class="empty-symbol">▤</div><h3>No courses just yet</h3><p>Add your subjects and create a syllabus checklist for each one.</p><button class="primary-btn" type="button" data-action="add-course"><span class="plus">＋</span>Add your first course</button></div>`}`;
  }

  function renderUnitShortNoteCard(course, unit, note) {
    return `<article class="short-note-card">
      <div class="short-note-view">${noteHtmlMarkup(note)}</div>
      <div class="short-note-actions"><button class="text-button" type="button" data-edit-unit-note="${escapeHtml(note.id)}" data-note-course-id="${escapeHtml(course.id)}" data-note-unit-id="${escapeHtml(unit.id)}">Edit</button><button class="note-delete" type="button" data-delete-unit-note="${escapeHtml(note.id)}" data-note-course-id="${escapeHtml(course.id)}" data-note-unit-id="${escapeHtml(unit.id)}" aria-label="Delete short note">×</button></div>
    </article>`;
  }

  function renderCourseShortNotes(course) {
    const groups = course.units.map((unit) => `<section class="unit-short-notes">
      <header class="unit-notes-heading"><div><h2>${escapeHtml(unit.title)}</h2><span class="panel-subtitle">Unit notes</span></div><button class="secondary-btn" type="button" data-add-unit-note="${escapeHtml(unit.id)}" data-note-course-id="${escapeHtml(course.id)}">＋ New note</button></header>
      <div class="unit-short-note-grid">${unit.notes.length ? unit.notes.map((note) => renderUnitShortNoteCard(course, unit, note)).join("") : `<div class="quiet-state">No notes for this unit yet.</div>`}</div>
    </section>`).join("");
    return `<section class="course-tab-content short-notes-content"><article class="panel short-notes-intro"><div class="panel-heading"><div><h2>Short notes</h2><p class="section-intro">Create separate notes for each unit in ${escapeHtml(course.name)}. Saved notes open in read mode.</p></div><span class="auto-save-label">Saved locally</span></div></article>${groups || `<div class="empty-state"><h3>Add a unit to organize short notes</h3><p>Each unit can hold multiple formatted notes.</p><button class="primary-btn" type="button" data-course-tab="syllabus">Open syllabus</button></div>`}</section>`;
  }

  function renderStickyNoteCard(note) {
    const text = String(note.text || "").trim();
    return `<article class="note-card ${NOTE_COLORS.includes(note.color) ? note.color : "butter"}" data-note-card="${escapeHtml(note.id)}">
      <div class="sticky-note-view">${text ? escapeHtml(text) : `<span class="empty-note-copy">No text yet</span>`}</div>
      <div class="note-tools"><div class="note-colors">${NOTE_COLORS.map((color) => `<button class="color-pick ${color}" type="button" data-note-color="${color}" data-note-id="${escapeHtml(note.id)}" aria-label="${color} note"></button>`).join("")}</div><div class="sticky-note-actions"><button class="text-button" type="button" data-edit-note="${escapeHtml(note.id)}">Edit</button><button class="note-delete" type="button" data-delete-note="${escapeHtml(note.id)}" aria-label="Delete note">×</button></div></div>
    </article>`;
  }

  function renderCourseDetail() {
    const profile = activeProfile();
    const course = profile.courses.find((item) => item.id === activeCourseId);
    if (!course) { setView("courses"); return; }
    ensureCourseUnits(course);
    const pct = courseProgress(course);
    const done = course.topics.filter((topic) => topic.done).length;
    const completedUnits = course.units.filter((unit) => unitIsComplete(course, unit)).length;
    const deadlines = (course.deadlines || []).map((deadline) => `<div class="deadline-row"><span class="deadline-kind">${escapeHtml(deadline.type || "deadline")}</span><span class="deadline-name">${escapeHtml(deadline.title)}</span><span class="deadline-date">${escapeHtml(formatDate(deadline.date))} · ${escapeHtml(daysUntil(deadline.date))}</span><button class="topic-delete" type="button" data-delete-deadline="${escapeHtml(deadline.id)}" aria-label="Delete deadline">×</button></div>`).join("");
    const units = course.units.map((unit, unitIndex) => {
      const topics = course.topics.filter((topic) => topic.unitId === unit.id);
      const filteredTopics = topics.filter((topic) => !showRevisionOnly || topic.needsRevision);
      const isDone = unitIsComplete(course, unit);
      const emptyTopicMessage = showRevisionOnly && topics.length ? "No topics in this unit are tagged for revision." : "No topics in this unit yet.";
      const topicRows = filteredTopics.map((topic) => `<div class="syllabus-topic${topic.done ? " is-done" : ""}">
        <input class="topic-check" type="checkbox" data-topic-toggle="${escapeHtml(topic.id)}" ${topic.done ? "checked" : ""} aria-label="Mark ${escapeHtml(topic.name)} complete">
        <input class="topic-inline-name" type="text" data-topic-name="${escapeHtml(topic.id)}" value="${escapeHtml(topic.name)}" aria-label="Edit topic name">
        <button class="revision-tag${topic.needsRevision ? " selected" : ""}" type="button" data-toggle-revision="${escapeHtml(topic.id)}" aria-pressed="${Boolean(topic.needsRevision)}">${topic.needsRevision ? "⚑ Needs revision" : "+ Revision tag"}</button>
        <div class="topic-reorder"><button type="button" data-move-topic="${escapeHtml(topic.id)}" data-direction="-1" aria-label="Move topic up" ${topics.indexOf(topic) === 0 ? "disabled" : ""}>↑</button><button type="button" data-move-topic="${escapeHtml(topic.id)}" data-direction="1" aria-label="Move topic down" ${topics.indexOf(topic) === topics.length - 1 ? "disabled" : ""}>↓</button></div>
        <button class="topic-delete" type="button" data-delete-topic="${escapeHtml(topic.id)}" aria-label="Delete topic">×</button>
      </div>`).join("");
      return `<article class="unit-card" data-unit-card="${escapeHtml(unit.id)}">
        <header class="unit-header">
          <label class="unit-completion"><input type="checkbox" data-unit-toggle="${escapeHtml(unit.id)}" ${isDone ? "checked" : ""} aria-label="Mark ${escapeHtml(unit.title)} complete"><span></span></label>
          <input class="unit-title-input" type="text" data-unit-title="${escapeHtml(unit.id)}" value="${escapeHtml(unit.title)}" aria-label="Edit unit title">
          <span class="unit-count">${topics.filter((topic) => topic.done).length}/${topics.length}</span>
          <div class="unit-actions"><button type="button" data-move-unit="${escapeHtml(unit.id)}" data-direction="-1" aria-label="Move unit up" ${unitIndex === 0 ? "disabled" : ""}>↑</button><button type="button" data-move-unit="${escapeHtml(unit.id)}" data-direction="1" aria-label="Move unit down" ${unitIndex === course.units.length - 1 ? "disabled" : ""}>↓</button><button type="button" data-delete-unit="${escapeHtml(unit.id)}" aria-label="Delete unit">×</button></div>
        </header>
        <div class="syllabus-topic-list">${topicRows || `<p class="unit-empty">${emptyTopicMessage}</p>`}</div>
        <button class="add-unit-topic" type="button" data-add-unit-topic="${escapeHtml(unit.id)}">＋ Add topic</button>
      </article>`;
    }).join("");
    const syllabus = `<section class="course-tab-content syllabus-content">
      <div class="section-title-row"><div><h2>Unit-by-unit syllabus</h2><p class="section-intro">${course.topics.length} topics across ${course.units.length} units</p></div><div class="inline-actions"><button class="text-button" type="button" data-action="toggle-revision-filter">${showRevisionOnly ? "Show all topics" : "Needs revision"}</button><button class="secondary-btn" type="button" data-action="build-syllabus">Build syllabus</button><button class="primary-btn" type="button" data-add-syllabus-unit>＋ Add unit</button></div></div>
      ${course.units.length ? `<div class="unit-list">${units}</div>` : `<div class="empty-state"><div class="empty-symbol">▤</div><h3>Start with Unit 1</h3><p>Add units and topic lists together, then track them inline as you study.</p><button class="primary-btn" type="button" data-action="build-syllabus">Build syllabus</button></div>`}
    </section>`;
    const materials = course.materials.filter((material) => {
      const matchesQuery = `${material.name} ${material.fileName || ""}`.toLowerCase().includes(materialQuery.toLowerCase());
      const selectedTypes = materialTypeFilter ? materialTypeFilter.split(",") : [];
      return matchesQuery && (!selectedTypes.length || selectedTypes.includes(fileExtension(material)));
    });
    const materialRows = materials.map((material) => {
      const ext = fileExtension(material);
      const type = FILE_TYPES[ext] || FILE_TYPES.pdf;
      const preview = type.preview ? `<button class="material-action" type="button" data-preview-material="${escapeHtml(material.id)}">Preview</button>` : "";
      return `<div class="material-row"><span class="file-type-badge ${escapeHtml(ext)}">${fileTypeLabel(material)}</span><div class="material-info"><strong>${escapeHtml(material.name)}</strong><small>${escapeHtml(formatBytes(material.size || 0))}${material.annotated ? ` · <span class="annotated-label">Annotated</span>` : ""}${material.bookmarks?.length ? ` · ${material.bookmarks.length} bookmark${material.bookmarks.length === 1 ? "" : "s"}` : ""}</small></div><div class="material-actions">${preview}<button class="material-action" type="button" data-open-material="${escapeHtml(material.id)}">Open in App</button><button class="material-action" type="button" data-resync-material="${escapeHtml(material.id)}">Update / Re-sync</button><button class="material-action" type="button" data-edit-material-notes="${escapeHtml(material.id)}">Notes</button><button class="material-action" type="button" data-share-material="${escapeHtml(material.id)}">Share</button><button class="material-action" type="button" data-rename-material="${escapeHtml(material.id)}">Rename</button><button class="material-delete" type="button" data-delete-material="${escapeHtml(material.id)}" aria-label="Delete ${escapeHtml(material.name)}">×</button></div></div>`;
    }).join("");
    const materialContent = `<section class="course-tab-content"><article class="panel"><div class="panel-heading"><h2>Study file vault</h2><div class="inline-actions"><button class="secondary-btn" type="button" data-action="share-all-files">Share / Download all</button><button class="primary-btn" type="button" data-action="upload-files">＋ Upload</button></div><input id="file-input" type="file" accept="${FILE_ACCEPT}" multiple hidden><input id="resync-file-input" type="file" accept="${FILE_ACCEPT}" hidden></div>${course.materials.length ? `<div class="material-filters"><input class="material-search" id="material-search" type="search" value="${escapeHtml(materialQuery)}" placeholder="Search study files…" aria-label="Search study files"><select id="material-type-filter" class="material-search" aria-label="Filter by file type"><option value="">All file types</option><option value="pdf" ${materialTypeFilter === "pdf" ? "selected" : ""}>PDF</option><option value="doc" ${materialTypeFilter === "doc" ? "selected" : ""}>DOC</option><option value="docx" ${materialTypeFilter === "docx" ? "selected" : ""}>DOCX</option><option value="ppt" ${materialTypeFilter === "ppt" ? "selected" : ""}>PPT</option><option value="pptx" ${materialTypeFilter === "pptx" ? "selected" : ""}>PPTX</option><option value="jpg,jpeg" ${materialTypeFilter === "jpg,jpeg" ? "selected" : ""}>JPG / JPEG</option><option value="png" ${materialTypeFilter === "png" ? "selected" : ""}>PNG</option><option value="webp" ${materialTypeFilter === "webp" ? "selected" : ""}>WEBP</option></select></div>` : ""}${materialRows ? `<div class="materials-list">${materialRows}</div>` : `<div class="quiet-state">${course.materials.length ? "No materials match those filters." : "Your course library is empty. Upload PDFs, Office documents, presentations, or images."}</div>`}</article></section>`;
    const shortNotes = renderCourseShortNotes(course);
    const topicProgressCaption = course.topics.length ? `${done}/${course.topics.length} topics done` : "No topics · mark topicless units complete";
    const overview = `<section class="course-tab-content"><section class="detail-overview"><article class="panel detail-progress"><div class="gauge" style="--pct:${pct}%;--gauge-color:${escapeHtml(course.color)}"><div class="gauge-inner">${pct}%<small>complete</small></div></div><div class="progress-caption">Weighted by ${course.units.length} unit${course.units.length === 1 ? "" : "s"} · ${topicProgressCaption}</div></article><article class="panel"><div class="panel-heading"><h2>Course snapshot</h2><span class="course-dot" style="background:${escapeHtml(course.color)}"></span></div>${progressBar(pct, course.color)}<div class="course-foot"><span>${100 - pct}% remaining</span><span>${completedUnits}/${course.units.length} units complete</span></div>${course.examDate ? `<div class="quiet-state" style="margin-top:15px">Exam day: <strong>${escapeHtml(formatDate(course.examDate))}</strong> · ${escapeHtml(daysUntil(course.examDate))} to go</div>` : `<div class="quiet-state" style="margin-top:15px">Set an exam date to see reminders as the day gets closer.</div>`}</article></section><article class="panel"><div class="panel-heading"><h2>Deadlines</h2><button class="primary-btn" type="button" data-action="add-deadline">＋ Add deadline</button></div>${deadlines || `<div class="quiet-state">No exam or assignment dates yet. Add one to get a countdown.</div>`}</article></section>`;
    const tabs = [["overview", "Overview"], ["syllabus", "Syllabus"], ["short-notes", "Short notes"], ["materials", "Study files"]];
    page.innerHTML = `<div class="course-detail-header"><button class="back-button" type="button" data-view="courses" aria-label="Back to courses">←</button><div class="course-dot" style="width:12px;height:12px;background:${escapeHtml(course.color)}"></div><div class="detail-title"><h1>${escapeHtml(course.name)}</h1><p>${escapeHtml(course.term || profile.term)}${course.examDate ? ` · Exam ${escapeHtml(formatDate(course.examDate))}` : ""}</p></div><div class="detail-actions"><button class="secondary-btn" type="button" data-action="edit-course">Edit</button><button class="secondary-btn" type="button" data-action="delete-course">Delete</button></div></div>
      <nav class="course-tabs" aria-label="Course sections">${tabs.map(([id, label]) => `<button type="button" class="course-tab${courseTab === id ? " active" : ""}" data-course-tab="${id}" aria-selected="${courseTab === id}">${label}</button>`).join("")}</nav>
      ${courseTab === "syllabus" ? syllabus : courseTab === "short-notes" ? shortNotes : courseTab === "materials" ? materialContent : overview}`;
  }

  function renderNotes() {
    const profile = activeProfile();
    const courseGroups = profile.courses.filter((course) => course.units.some((unit) => unit.notes.some((note) => shortNoteText(note))));
    const sticky = profile.notes.length ? `<section class="notes-grid">${profile.notes.map(renderStickyNoteCard).join("")}</section>` : `<div class="quiet-state">No standalone sticky notes yet. Add one for a quick formula, reminder, or to-do.</div>`;
    const grouped = courseGroups.length ? courseGroups.map((course) => `<section class="course-note-group"><div class="section-title-row"><div><h2>${escapeHtml(course.name)}</h2><span class="panel-subtitle">Short notes by unit</span></div><button class="text-button" type="button" data-open-course-notes="${escapeHtml(course.id)}">Open course notes →</button></div>${course.units.filter((unit) => unit.notes.some((note) => shortNoteText(note))).map((unit) => `<section class="course-unit-note-group"><h3>${escapeHtml(unit.title)}</h3><div class="unit-short-note-grid">${unit.notes.filter((note) => shortNoteText(note)).map((note) => renderUnitShortNoteCard(course, unit, note)).join("")}</div></section>`).join("")}</section>`).join("") : `<div class="quiet-state">Course short notes will appear here, grouped by subject and unit, as you write them.</div>`;
    page.innerHTML = `<div class="page-heading"><div><div class="eyebrow">QUICK THOUGHTS, ALL IN ONE PLACE</div><h1>Sticky notes</h1><p>Subject notes and quick reminders, organized together.</p></div><button class="primary-btn" type="button" data-action="add-note"><span class="plus">＋</span> New note</button></div>
      <section class="notes-group-section"><div class="section-title-row"><h2>Course notes</h2><span class="field-help">Automatically grouped from each course</span></div>${grouped}</section>
      <section class="notes-group-section"><div class="section-title-row"><h2>Quick sticky notes</h2></div>${sticky}</section>`;
  }

  function renderSettings() {
    const profile = activeProfile();
    page.innerHTML = `<div class="page-heading"><div><div class="eyebrow">YOUR STUDY HELPER</div><h1>Settings & backup</h1><p>Personalize your workspace and keep a copy of your data.</p></div><button class="primary-btn" id="settings-install" type="button" data-action="install-app" ${deferredInstallPrompt ? "" : "hidden"}>↓ &nbsp;Install app</button></div>
      <section class="settings-grid"><article class="setting-card"><h2>Student profile</h2><p>Make this workspace yours. Your name and academic term appear across your dashboard.</p><button class="secondary-btn" type="button" data-action="edit-profile">Edit profile</button><div class="quiet-state" style="margin-top:15px"><strong>${escapeHtml(profile.name)}</strong><br>${escapeHtml(profile.term)}</div></article>
      <article class="setting-card"><h2>Workspace profiles</h2><p>Keep separate progress for different semesters, classes, or students using this browser.</p><div class="setting-actions"><button class="secondary-btn" type="button" data-action="switch-profile">Switch profile</button><button class="primary-btn" type="button" data-action="new-profile">＋ New profile</button></div><div class="quiet-state" style="margin-top:15px">${state.profiles.length} workspace${state.profiles.length === 1 ? "" : "s"} on this device</div></article>
      <article class="setting-card"><h2>Workspace tag</h2><p>Add an optional label beside Study Helper, such as a semester or study goal.</p><div class="quiet-state" style="margin-bottom:12px">Current tag: <strong>${escapeHtml(state.workspaceTitle || "None")}</strong></div><button class="secondary-btn" type="button" data-action="edit-workspace-title">Edit workspace tag</button></article>
      <article class="setting-card"><h2>Export your data</h2><p>Download a JSON backup of profiles, courses, daily plans, notes, focus totals, progress, settings, and saved study files.</p><button class="primary-btn" type="button" data-action="export-data">↓ &nbsp;Export backup</button></article>
      <article class="setting-card"><h2>Import a backup</h2><p>Restore your data from a JSON backup. This replaces profiles currently saved in this browser.</p><button class="secondary-btn" type="button" data-action="import-data">↑ &nbsp;Choose backup file</button><input id="import-input" type="file" accept="application/json,.json" hidden></article>
      <article class="setting-card"><h2>Install &amp; use offline</h2><p>Study Helper can be installed from a secure origin (HTTPS or localhost). Its app shell is cached for offline use. Browser file:// mode works locally but cannot install a service worker.</p><div class="setting-actions"><button class="secondary-btn" type="button" data-action="install-app" ${deferredInstallPrompt ? "" : "disabled"}>↓ &nbsp;Install app</button><span class="field-help">${deferredInstallPrompt ? "Ready to install on this device." : "Use VS Code Live Server to enable install and offline support."}</span></div></article>
      <article class="setting-card"><h2>Your privacy</h2><p>Your information stays in this browser's local storage and IndexedDB. This app has no account server or external database. Export a backup before clearing site data or changing devices.</p><div class="quiet-state">For local preview: open this folder in VS Code, install the Live Server extension if needed, then choose <strong>Open with Live Server</strong>.</div></article></section>`;
  }

  function render() {
    const labels = { dashboard: "Dashboard", courses: "My courses", "course-detail": "Course details", focus: "Focus timer", notes: "Sticky notes", settings: "Settings & backup" };
    $("#breadcrumb-current").textContent = labels[currentView] || "Dashboard";
    if (currentView === "courses") renderCourses();
    else if (currentView === "course-detail") renderCourseDetail();
    else if (currentView === "focus") renderFocus();
    else if (currentView === "notes") renderNotes();
    else if (currentView === "settings") renderSettings();
    else renderDashboard();
  }

  function openModal(title, subtitle, content, onSubmit, options = {}) {
    const backdrop = $("#modal-backdrop");
    const card = $("#modal-card");
    card.className = `modal-card${options.wide ? " wide" : ""}`;
    card.innerHTML = `<div class="modal-heading"><div><h2 id="modal-title">${escapeHtml(title)}</h2>${subtitle ? `<p>${escapeHtml(subtitle)}</p>` : ""}</div><button type="button" class="modal-close" data-close-modal aria-label="Close dialog">×</button></div>${content}`;
    backdrop.classList.add("open");
    backdrop.setAttribute("aria-hidden", "false");
    const form = $("form", card);
    if (form && onSubmit) form.addEventListener("submit", (event) => { event.preventDefault(); onSubmit(new FormData(form), form); });
    const focusable = $("input:not([type=hidden]),textarea,select,button", card);
    if (focusable) focusable.focus();
  }

  function openUnitShortNoteEditor(course, unit, note = null) {
    const savedHtml = note ? noteHtmlMarkup(note) : "";
    openModal(note ? "Edit short note" : "New short note", `${course.name} · ${unit.title}`, `<form><div class="editor-toolbar" role="toolbar" aria-label="Short note formatting">
      <button type="button" data-editor-command="bold" aria-label="Bold"><strong>B</strong></button><button type="button" data-editor-command="italic" aria-label="Italic"><em>I</em></button><button type="button" data-editor-command="underline" aria-label="Underline"><u>U</u></button><span class="toolbar-divider"></span><button type="button" data-editor-command="insertUnorderedList" aria-label="Bulleted list">• List</button><button type="button" data-editor-command="insertOrderedList" aria-label="Numbered list">1. List</button><button type="button" data-editor-command="formatBlock" data-editor-value="h2">Heading</button><button type="button" data-editor-command="hiliteColor" data-editor-value="#f2dfa0">Highlight</button>
      </div><div class="notes-document" id="unit-short-note-editor" contenteditable="true" role="textbox" aria-multiline="true" aria-label="Short note" data-placeholder="Write a short note for this unit…">${savedHtml}</div><div class="modal-footer"><button type="button" class="secondary-btn" data-close-modal>Cancel</button><button class="primary-btn" type="submit">Save note</button></div></form>`, (_data, form) => {
      const editor = $("#unit-short-note-editor", form);
      const html = sanitizeRichHtml(editor?.innerHTML || "");
      if (!stripHtml(html).trim()) { showToast("Add some text before saving this note.", true); editor?.focus(); return; }
      const now = new Date().toISOString();
      if (note) { note.html = html; note.updatedAt = now; }
      else unit.notes.unshift({ id: uid(), html, createdAt: now, updatedAt: now });
      saveState(); closeModal(); render();
    }, { wide: true });
    $("#unit-short-note-editor")?.focus();
  }

  function openStickyNoteEditor(note = null) {
    openModal(note ? "Edit sticky note" : "New sticky note", "A quick reminder, formula, or thought. Saved locally in this workspace.", `<form><div class="field"><label for="sticky-note-text">Note</label><textarea id="sticky-note-text" name="text" maxlength="1200" required placeholder="Write your note…">${escapeHtml(note?.text || "")}</textarea></div><div class="field"><label for="sticky-note-color">Color</label><select id="sticky-note-color" name="color">${NOTE_COLORS.map((color) => `<option value="${color}" ${color === (note?.color || NOTE_COLORS[0]) ? "selected" : ""}>${color.charAt(0).toUpperCase()}${color.slice(1)}</option>`).join("")}</select></div><div class="modal-footer"><button type="button" class="secondary-btn" data-close-modal>Cancel</button><button class="primary-btn" type="submit">Save note</button></div></form>`, (data) => {
      const text = String(data.get("text") || "").trim();
      if (!text) { showToast("Add some text before saving this note.", true); return; }
      const color = NOTE_COLORS.includes(data.get("color")) ? data.get("color") : NOTE_COLORS[0];
      if (note) { note.text = text; note.color = color; }
      else activeProfile().notes.unshift({ id: uid(), text, color });
      saveState(); closeModal(); render();
    });
  }

  function closeModal() {
    $("#modal-backdrop").classList.remove("open");
    $("#modal-backdrop").setAttribute("aria-hidden", "true");
    $("#modal-card").innerHTML = "";
    if (pdfObjectUrl) { URL.revokeObjectURL(pdfObjectUrl); pdfObjectUrl = null; }
  }

  function profileForm(profile = null) {
    profilePhotoSource = validProfilePhoto(profile?.photoDataUrl);
    profilePhotoDataUrl = profilePhotoSource;
    openModal(profile ? "Edit your profile" : "Create a workspace", "Your academic setup is personal. Change it whenever you like.", `<form><div class="profile-photo-editor"><div class="profile-photo-preview" id="profile-photo-preview">${profilePhotoMarkup(profilePhotoDataUrl, (profile?.name || "S").trim().charAt(0).toUpperCase())}</div><div class="profile-photo-controls"><label class="secondary-btn photo-upload" for="profile-photo-file">Upload photo</label><input id="profile-photo-file" type="file" accept="image/*" hidden><button type="button" class="text-button" data-action="clear-profile-photo">Remove photo</button><label class="field-help" for="profile-photo-zoom">Crop zoom</label><input id="profile-photo-zoom" type="range" min="1" max="2.4" step="0.05" value="1" aria-label="Profile photo crop zoom"></div></div><div class="field"><label for="profile-name-input">Your name</label><input id="profile-name-input" name="name" maxlength="60" required value="${escapeHtml(profile?.name || "")}" placeholder="e.g. Alex Morgan"></div><div class="field"><label for="profile-term-input">Class, semester, or department</label><input id="profile-term-input" name="term" maxlength="80" required value="${escapeHtml(profile?.term || "")}" placeholder="e.g. Fall semester · Year 2"></div><div class="modal-footer"><button type="button" class="secondary-btn" data-close-modal>Cancel</button><button class="primary-btn" id="profile-save-button" type="submit">${profile ? "Save changes" : "Create workspace"}</button></div></form>`, (data) => {
      const name = String(data.get("name")).trim();
      const term = String(data.get("term")).trim();
      if (!name || !term) return;
      if (profile) { profile.name = name; profile.term = term; profile.photoDataUrl = profilePhotoDataUrl; }
      else { const created = newProfile(name, term); created.photoDataUrl = profilePhotoDataUrl; state.profiles.push(created); state.activeProfileId = created.id; currentView = "dashboard"; }
      saveState(); closeModal(); render();
    });
  }

  function cropProfilePhoto(dataUrl, zoom) {
    return new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => {
        try {
          const side = Math.min(image.naturalWidth, image.naturalHeight) / zoom;
          const sourceX = (image.naturalWidth - side) / 2;
          const sourceY = (image.naturalHeight - side) / 2;
          const canvas = document.createElement("canvas");
          canvas.width = 400;
          canvas.height = 400;
          canvas.getContext("2d").drawImage(image, sourceX, sourceY, side, side, 0, 0, 400, 400);
          resolve(canvas.toDataURL("image/jpeg", 0.86));
        } catch (error) {
          reject(error);
        }
      };
      image.onerror = () => reject(new Error("This image couldn't be opened for cropping."));
      image.src = dataUrl;
    });
  }

  async function updateProfilePhotoPreview() {
    const sequence = ++photoRenderSequence;
    const nextPhoto = profilePhotoSource
      ? await cropProfilePhoto(profilePhotoSource, Number($("#profile-photo-zoom")?.value || 1))
      : "";
    if (sequence !== photoRenderSequence) return;
    profilePhotoDataUrl = nextPhoto;
    const preview = $("#profile-photo-preview");
    if (preview) preview.innerHTML = profilePhotoMarkup(profilePhotoDataUrl, ($("#profile-name-input")?.value || "S").trim().charAt(0).toUpperCase());
  }

  function courseForm(course = null) {
    const profile = activeProfile();
    openModal(course ? "Edit course" : "Add a course", "Add a subject and make it your own.", `<form><div class="field"><label for="course-name">Course name</label><input id="course-name" name="name" maxlength="80" required value="${escapeHtml(course?.name || "")}" placeholder="e.g. Data Structures"></div><div class="form-grid"><div class="field"><label for="course-term">Class or semester</label><input id="course-term" name="term" maxlength="80" value="${escapeHtml(course?.term || profile.term)}" placeholder="${escapeHtml(profile.term)}"></div><div class="field"><label for="course-exam">Exam date <span style="font-weight:400">(optional)</span></label><input id="course-exam" name="examDate" type="date" value="${escapeHtml(course?.examDate || "")}"></div></div><div class="field"><label for="course-color">Course color</label><input id="course-color" name="color" type="color" value="${escapeHtml(course?.color || COURSE_COLORS[profile.courses.length % COURSE_COLORS.length])}"></div><div class="modal-footer"><button type="button" class="secondary-btn" data-close-modal>Cancel</button><button class="primary-btn" type="submit">${course ? "Save changes" : "Add course"}</button></div></form>`, (data) => {
      const name = String(data.get("name")).trim();
      if (!name) return;
      const values = { name, term: String(data.get("term")).trim() || profile.term, examDate: String(data.get("examDate")), color: String(data.get("color")) };
      if (course) {
        const previousExamDate = course.examDate;
        Object.assign(course, values);
        if (!Array.isArray(course.deadlines)) course.deadlines = [];
        const primaryExam = course.deadlines.find((deadline) => deadline.type === "exam" && (deadline.date === previousExamDate || deadline.title === "Exam"));
        if (values.examDate) {
          if (primaryExam) primaryExam.date = values.examDate;
          else course.deadlines.push({ id: uid(), title: "Exam", date: values.examDate, type: "exam" });
        } else if (primaryExam && primaryExam.date === previousExamDate && primaryExam.title === "Exam") {
          course.deadlines = course.deadlines.filter((deadline) => deadline.id !== primaryExam.id);
        }
      } else {
        const created = { id: uid(), ...values, units: [], topics: [], shortNotes: "", materials: [], deadlines: [] };
        if (values.examDate) created.deadlines.push({ id: uid(), title: "Exam", date: values.examDate, type: "exam" });
        profile.courses.push(created);
      }
      saveState(); closeModal(); render();
    });
  }

  function addSyllabusBuilderRow(form, values = {}) {
    const container = $("#syllabus-unit-builder", form);
    if (!container) return;
    const index = container.querySelectorAll(".unit-builder-row").length + 1;
    const row = document.createElement("section");
    row.className = "unit-builder-row";
    row.dataset.unitId = values.id || "";
    row.innerHTML = `<div class="unit-builder-heading"><strong>Unit ${index}</strong><button type="button" class="text-button" data-builder-remove-unit aria-label="Remove Unit ${index}">Remove</button></div><div class="field"><label for="builder-unit-title-${index}">Unit title</label><input id="builder-unit-title-${index}" class="builder-unit-title" maxlength="100" value="${escapeHtml(values.title || "")}" placeholder="e.g. Foundations and key concepts"></div><div class="field"><label for="builder-unit-topics-${index}">Topics (one per line)</label><textarea id="builder-unit-topics-${index}" class="builder-unit-topics" maxlength="4000" placeholder="Arrays and linked lists&#10;Time complexity&#10;Practice problems">${escapeHtml(values.topics || "")}</textarea></div>`;
    container.append(row);
  }

  function renumberSyllabusBuilder(form) {
    const rows = Array.from(form.querySelectorAll(".unit-builder-row"));
    rows.forEach((row, index) => {
      const label = row.querySelector(".unit-builder-heading strong");
      const remove = row.querySelector("[data-builder-remove-unit]");
      const titleInput = row.querySelector(".builder-unit-title");
      const topicsInput = row.querySelector(".builder-unit-topics");
      const labels = row.querySelectorAll(".field label");
      if (label) label.textContent = `Unit ${index + 1}`;
      if (remove) remove.setAttribute("aria-label", `Remove Unit ${index + 1}`);
      if (titleInput) titleInput.id = `builder-unit-title-${index + 1}`;
      if (topicsInput) topicsInput.id = `builder-unit-topics-${index + 1}`;
      if (labels[0]) labels[0].htmlFor = `builder-unit-title-${index + 1}`;
      if (labels[1]) labels[1].htmlFor = `builder-unit-topics-${index + 1}`;
    });
  }

  function openSyllabusBuilder(course) {
    const existingUnits = course.units || [];
    const initialRows = existingUnits.length ? existingUnits.map((unit) => ({
      id: unit.id,
      title: unit.title,
      topics: course.topics.filter((topic) => topic.unitId === unit.id).map((topic) => topic.name).join("\n")
    })).concat([{ title: "", topics: "" }]) : [{ title: "", topics: "" }];
    openModal("Build your syllabus", "Add unit titles and list each unit's topics on separate lines. You can edit and reorder everything later.", `<form id="syllabus-builder-form"><div id="syllabus-unit-builder"></div><button class="secondary-btn builder-add-button" type="button" data-builder-add-unit>＋ Add another unit</button><div class="modal-footer"><button type="button" class="secondary-btn" data-close-modal>Cancel</button><button class="primary-btn" type="submit">Confirm syllabus</button></div></form>`, (_data, form) => {
      const rows = Array.from(form.querySelectorAll(".unit-builder-row"));
      const previousUnits = course.units || [];
      const previousTopics = course.topics || [];
      const nextUnits = [];
      const nextTopics = [];
      rows.forEach((row, index) => {
        const title = row.querySelector(".builder-unit-title").value.trim();
        const names = row.querySelector(".builder-unit-topics").value.split(/\r?\n/).map((name) => name.trim()).filter(Boolean);
        if (!title && !names.length) return;
        const previousUnit = previousUnits.find((item) => item.id === row.dataset.unitId) || (!row.dataset.unitId && !existingUnits.length ? previousUnits[index] : null);
        const previousUnitId = previousUnit?.id;
        const previousUnitTopics = previousTopics.filter((topic) => topic.unitId === previousUnitId);
        const unit = { id: previousUnitId || uid(), title: title || `Unit ${index + 1}`, done: names.length || !previousUnitTopics.length ? Boolean(previousUnit?.done) : false, notes: previousUnit?.notes || [] };
        nextUnits.push(unit);
        const claimed = new Set();
        names.forEach((name) => {
          const match = previousTopics.find((topic) => topic.unitId === previousUnitId && topic.name.trim().toLowerCase() === name.toLowerCase() && !claimed.has(topic.id));
          if (match) claimed.add(match.id);
          nextTopics.push(match ? { ...match, name, unitId: unit.id } : { id: uid(), name, unitId: unit.id, done: false, needsRevision: false });
        });
      });
      if (!nextUnits.length) { showToast("Add at least one unit title or topic before confirming.", true); return; }
      const validTopicIds = new Set(nextTopics.map((topic) => topic.id));
      Object.values(activeProfile().dailyPlans || {}).forEach((plan) => plan.items?.forEach((item) => {
        if (item.courseId === course.id && item.topicId && !validTopicIds.has(item.topicId)) item.topicId = "";
      }));
      course.units = nextUnits;
      course.topics = nextTopics;
      ensureCourseUnits(course);
      courseTab = "syllabus";
      saveState(); closeModal(); render();
    }, { wide: true });
    const form = $("#syllabus-builder-form");
    initialRows.forEach((row) => addSyllabusBuilderRow(form, row));
    $(".builder-unit-title", form)?.focus();
  }

  function openProfiles() {
    const options = state.profiles.map((profile) => `<button class="profile-option${profile.id === state.activeProfileId ? " selected" : ""}" type="button" data-select-profile="${escapeHtml(profile.id)}"><span class="avatar">${escapeHtml(profile.name.trim().charAt(0).toUpperCase())}</span><span><strong>${escapeHtml(profile.name)}</strong><small>${escapeHtml(profile.term)}</small></span>${profile.id === state.activeProfileId ? '<span class="checkmark">✓</span>' : ""}</button>`).join("");
    openModal("Switch workspace", "Each workspace keeps its own courses and notes.", `<div class="profile-list">${options}</div><button class="primary-btn" type="button" data-action="new-profile">＋ Create another workspace</button>`);
  }

  function rememberRecent(profile, course, material) {
    profile.recentFiles = (profile.recentFiles || []).filter((entry) => entry.materialId !== material.id);
    profile.recentFiles.unshift({ courseId: course.id, materialId: material.id, openedAt: new Date().toISOString() });
    profile.recentFiles = profile.recentFiles.slice(0, 6);
    saveState();
  }

  function openFilePreview(course, material) {
    const type = FILE_TYPES[fileExtension(material)];
    if (!type?.preview) { showToast("Preview is available for PDFs and images.", true); return; }
    getMaterial(material.id).then((record) => {
      if (!record?.blob) { showToast("This file isn't available in local storage.", true); return; }
      rememberRecent(activeProfile(), course, material);
      if (pdfObjectUrl) URL.revokeObjectURL(pdfObjectUrl);
      pdfObjectUrl = URL.createObjectURL(record.blob);
      const content = fileExtension(material) === "pdf"
        ? `<iframe class="modal-pdf" title="${escapeHtml(material.name)}" src="${pdfObjectUrl}"></iframe>`
        : `<div class="image-preview-wrap"><img class="image-preview" src="${pdfObjectUrl}" alt="${escapeHtml(material.name)}"></div>`;
      openModal(material.name, `${course.name} · Stored privately in this browser.`, content, null, { wide: true });
    }).catch((error) => { console.error("Could not preview study file.", error); showToast("Couldn't preview this file.", true); });
  }

  async function openInDeviceApp(profile, course, material) {
    let popup = null;
    try {
      popup = window.open("about:blank", "_blank");
      const record = await getMaterial(material.id);
      if (!record?.blob) throw new Error("This file isn't available in local storage.");
      const url = URL.createObjectURL(record.blob);
      rememberRecent(profile, course, material);
      if (popup) {
        popup.location.href = url;
        window.setTimeout(() => URL.revokeObjectURL(url), 60000);
      } else {
        downloadUrl(url, materialFileName(material));
        window.setTimeout(() => URL.revokeObjectURL(url), 30000);
        showToast("The file was downloaded. Open it with your device's preferred app.");
      }
    } catch (error) {
      if (popup) popup.close();
      console.error("Could not open study file.", error);
      showToast(error.message || "Couldn't open this file.", true);
    }
  }

  function downloadUrl(url, filename) {
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.rel = "noopener";
    document.body.append(link);
    link.click();
    link.remove();
  }

  async function shareMaterial(profile, course, material) {
    try {
      const record = await getMaterial(material.id);
      if (!record?.blob) throw new Error("This file isn't available in local storage.");
      if (typeof File === "function" && navigator.share && typeof navigator.canShare === "function") {
        const file = new File([record.blob], materialFileName(material), { type: record.blob.type || fileMime(material) });
        if (navigator.canShare({ files: [file] })) {
          await navigator.share({ files: [file], title: material.name });
          rememberRecent(profile, course, material);
          showToast("Study file shared.");
          return;
        }
      }
      const url = URL.createObjectURL(record.blob);
      downloadUrl(url, materialFileName(material));
      window.setTimeout(() => URL.revokeObjectURL(url), 30000);
      showToast("File sharing isn't supported here, so a copy was downloaded.");
    } catch (error) {
      if (error.name === "AbortError") return;
      console.error("Could not share study file.", error);
      showToast(error.message || "Couldn't share this file.", true);
    }
  }

  async function shareAllMaterials(profile, course) {
    try {
      if (!course.materials.length) { showToast("There are no files in this subject yet.", true); return; }
      const records = await Promise.all(course.materials.map((material) => getMaterial(material.id)));
      records.forEach((record, index) => {
        if (!record?.blob) throw new Error(`"${course.materials[index].name}" is missing from local storage.`);
      });
      if (typeof File === "function" && navigator.share && typeof navigator.canShare === "function") {
        const files = records.map((record, index) => new File([record.blob], materialFileName(course.materials[index]), { type: record.blob.type || fileMime(course.materials[index]) }));
        if (navigator.canShare({ files })) {
          await navigator.share({ files, title: `${course.name} study files` });
          showToast("Subject files shared.");
          return;
        }
      }
      for (let index = 0; index < records.length; index += 1) {
        const url = URL.createObjectURL(records[index].blob);
        downloadUrl(url, materialFileName(course.materials[index]));
        window.setTimeout(() => URL.revokeObjectURL(url), 30000);
        await new Promise((resolve) => window.setTimeout(resolve, 250));
      }
      showToast("Starting downloads for all subject files. Allow multiple downloads if your browser asks.");
    } catch (error) {
      if (error.name === "AbortError") return;
      console.error("Could not share or download subject files.", error);
      showToast(error.message || "Couldn't share or download these files.", true);
    }
  }

  function editMaterialNotes(material) {
    const bookmarks = Array.isArray(material.bookmarks) ? material.bookmarks.join(", ") : "";
    openModal("Bookmarks & quick notes", `Keep page references and highlights for ${material.name}.`, `<form><div class="field"><label for="material-bookmarks">Page bookmarks</label><input id="material-bookmarks" name="bookmarks" maxlength="300" value="${escapeHtml(bookmarks)}" placeholder="e.g. 4, 12, 27"></div><div class="field"><label for="material-summary">Summary / highlight notes</label><textarea id="material-summary" name="summary" maxlength="2000" placeholder="Key ideas, formulas, or passages to revisit…">${escapeHtml(material.summary || "")}</textarea></div><div class="modal-footer"><button type="button" class="secondary-btn" data-close-modal>Cancel</button><button class="primary-btn" type="submit">Save notes</button></div></form>`, (data) => {
      material.bookmarks = String(data.get("bookmarks")).split(/[,\n]/).map((page) => page.trim()).filter(Boolean).slice(0, 30);
      material.summary = String(data.get("summary")).trim();
      saveState(); closeModal(); render();
    });
  }

  function fileExtension(material) {
    if (!material || typeof material !== "object") return "pdf";
    const name = (typeof material.fileName === "string" && material.fileName) || (typeof material.name === "string" && material.name) || "";
    const extension = name.match(/\.([^.]+)$/)?.[1]?.toLowerCase();
    if (extension && isSupportedExtension(extension)) return extension;
    return isSupportedExtension(material.fileType) ? material.fileType : "pdf";
  }

  function isSupportedExtension(extension) {
    return typeof extension === "string" && Object.prototype.hasOwnProperty.call(FILE_TYPES, extension);
  }

  function fileTypeLabel(material) {
    return FILE_TYPES[fileExtension(material)]?.label || "FILE";
  }

  function fileMime(material) {
    return FILE_TYPES[fileExtension(material)]?.mime || "application/octet-stream";
  }

  function materialFileName(material) {
    const extension = fileExtension(material);
    return material.fileName || `${material.name || "study-material"}.${extension}`;
  }

  function openPlanForm(existing = null) {
    const profile = activeProfile();
    const plan = todaysPlan(profile);
    const courseOptions = profile.courses.map((course) => `<option value="${escapeHtml(course.id)}" ${existing?.courseId === course.id ? "selected" : ""}>${escapeHtml(course.name)}</option>`).join("");
    const linkedOptions = profile.courses.flatMap((course) => course.topics.map((topic) => {
      const value = `${course.id}::${topic.id}`;
      return `<option value="${escapeHtml(value)}" ${existing?.topicId === topic.id ? "selected" : ""}>${escapeHtml(course.name)} — ${escapeHtml(topic.name)}</option>`;
    })).join("");
    const isCustom = !existing?.courseId;
    openModal(existing ? "Edit today's task" : "Add to today's plan", "Plan one focused step for today. You can optionally connect it to a syllabus topic.", `<form><div class="field"><label for="plan-course">Subject</label><select name="courseId" id="plan-course"><option value="">Custom subject…</option>${courseOptions}</select></div><div class="field ${isCustom ? "" : "is-hidden"}" id="custom-subject-wrap"><label for="custom-subject">Custom subject name</label><input id="custom-subject" name="customSubject" maxlength="80" value="${escapeHtml(isCustom ? existing?.courseName || "" : "")}" placeholder="e.g. Independent reading"></div><div class="field"><label for="plan-task">Topic or task</label><input id="plan-task" name="task" maxlength="120" required value="${escapeHtml(existing?.task || "")}" placeholder="e.g. Review lecture notes"></div><div class="field"><label for="plan-topic">Link to a syllabus topic <span style="font-weight:400">(optional)</span></label><select id="plan-topic" name="topicRef"><option value="">No linked topic</option>${linkedOptions}</select></div><div class="modal-footer"><button type="button" class="secondary-btn" data-close-modal>Cancel</button><button class="primary-btn" type="submit">${existing ? "Save task" : "Add task"}</button></div></form>`, (data) => {
      const task = String(data.get("task")).trim();
      const courseId = String(data.get("courseId"));
      const customSubject = String(data.get("customSubject")).trim();
      const selectedCourse = profile.courses.find((course) => course.id === courseId);
      const topicRef = String(data.get("topicRef"));
      const [linkedCourseId, topicId] = topicRef ? topicRef.split("::") : ["", ""];
      const linkedCourse = profile.courses.find((course) => course.id === linkedCourseId);
      const linkedTopic = linkedCourse?.topics.find((topic) => topic.id === topicId);
      if (!task || (!selectedCourse && !customSubject && !linkedCourse)) { showToast("Choose a subject or enter a custom subject.", true); return; }
      const values = {
        courseId: linkedCourse?.id || selectedCourse?.id || "",
        courseName: linkedCourse?.name || selectedCourse?.name || customSubject,
        task,
        topicId: linkedTopic?.id || "",
        done: existing?.done || false
      };
      if (existing) Object.assign(existing, values);
      else plan.items.push({ id: uid(), ...values });
      saveState(); closeModal(); render();
    });
  }

  function openDeadlineForm(course) {
    openModal("Add a deadline", `Set an exam or assignment date for ${course.name}.`, `<form><div class="field"><label for="deadline-type">Deadline type</label><select id="deadline-type" name="type"><option value="exam">Exam</option><option value="assignment">Assignment</option><option value="quiz">Quiz</option><option value="project">Project</option></select></div><div class="field"><label for="deadline-title">Name</label><input id="deadline-title" name="title" maxlength="80" required placeholder="e.g. Midterm examination"></div><div class="field"><label for="deadline-date">Due date</label><input id="deadline-date" name="date" type="date" required min="${dateKey()}"></div><div class="modal-footer"><button type="button" class="secondary-btn" data-close-modal>Cancel</button><button class="primary-btn" type="submit">Save deadline</button></div></form>`, (data) => {
      const title = String(data.get("title")).trim();
      const date = String(data.get("date"));
      if (!title || !date) return;
      if (!Array.isArray(course.deadlines)) course.deadlines = [];
      const type = String(data.get("type"));
      const deadline = { id: uid(), title, date, type };
      course.deadlines.push(deadline);
      if (type === "exam" && !course.examDate) course.primaryExamDeadlineId = deadline.id;
      if (type === "exam" && !course.examDate) course.examDate = date;
      saveState(); closeModal(); render();
    });
  }

  function updateTimerDisplay() {
    const clock = $("#focus-clock");
    const widgetClock = $("#focus-widget-clock");
    if (clock) clock.textContent = formatTimer(timerSeconds);
    if (widgetClock) widgetClock.textContent = formatTimer(timerSeconds);
    const status = $("#focus-status");
    if (status) status.textContent = timerRunning ? "You're doing great. Stay with it." : timerSeconds === (state.focusDuration || 25) * 60 ? "Ready when you are." : "Paused. Pick it up when you're ready.";
    const dial = $(".focus-dial");
    if (dial) dial.style.setProperty("--focus-progress", `${Math.round(((state.focusDuration * 60 - timerSeconds) / (state.focusDuration * 60)) * 100)}%`);
  }

  function startTimer() {
    if (timerRunning) return;
    const courseSelect = $("#focus-course") || $("#focus-course-widget");
    if (courseSelect) state.focusCourseId = courseSelect.value;
    timerProfileId = activeProfile().id;
    timerCourseId = state.focusCourseId || "";
    if (timerSeconds <= 0) timerSeconds = (state.focusDuration || 25) * 60;
    timerRunning = true;
    timerDeadline = Date.now() + timerSeconds * 1000;
    saveState();
    render();
    timerInterval = window.setInterval(tickTimer, 250);
    tickTimer();
  }

  function pauseTimer() {
    if (!timerRunning) return;
    timerSeconds = Math.max(0, Math.ceil((timerDeadline - Date.now()) / 1000));
    timerRunning = false;
    window.clearInterval(timerInterval);
    timerInterval = null;
    updateTimerDisplay();
    render();
  }

  function resetTimer() {
    timerRunning = false;
    window.clearInterval(timerInterval);
    timerInterval = null;
    timerSeconds = (state.focusDuration || 25) * 60;
    render();
  }

  function tickTimer() {
    timerSeconds = Math.max(0, Math.ceil((timerDeadline - Date.now()) / 1000));
    updateTimerDisplay();
    if (!timerSeconds) {
      timerRunning = false;
      window.clearInterval(timerInterval);
      timerInterval = null;
      const profile = state.profiles.find((item) => item.id === timerProfileId) || activeProfile();
      profile.focusMinutes = (profile.focusMinutes || 0) + (state.focusDuration || 25);
      const focusedCourse = profile.courses.find((course) => course.id === timerCourseId);
      if (focusedCourse) focusedCourse.focusMinutes = (focusedCourse.focusMinutes || 0) + (state.focusDuration || 25);
      recordStudyDay(profile);
      saveState();
      showToast("Focus session complete. Nice work!");
      render();
    }
  }

  function syncClock() {
    const now = new Date();
    const clock = $("#live-clock");
    if (clock) clock.textContent = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit", second: "2-digit", hour12: !state.clock24 }).format(now);
    const date = $("#today-label");
    if (date) date.textContent = new Intl.DateTimeFormat(undefined, { weekday: "long", month: "short", day: "numeric" }).format(now);
    if (dateKey(now) !== lastRenderedDate) {
      lastRenderedDate = dateKey(now);
      render();
    }
  }

  function openDb() {
    if (!("indexedDB" in window)) return Promise.reject(new Error("IndexedDB is not available in this browser."));
    if (!dbPromise) dbPromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains("pdfs")) db.createObjectStore("pdfs", { keyPath: "id" });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error("Could not open PDF storage."));
    });
    return dbPromise;
  }

  function putMaterial(id, blob) {
    return openDb().then((db) => new Promise((resolve, reject) => {
      const request = db.transaction("pdfs", "readwrite").objectStore("pdfs").put({ id, blob });
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error || new Error("Could not save study file."));
    }));
  }

  function getMaterial(id) {
    return openDb().then((db) => new Promise((resolve, reject) => {
      const request = db.transaction("pdfs", "readonly").objectStore("pdfs").get(id);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error("Could not read study file."));
    }));
  }

  function deleteMaterial(id) {
    return openDb().then((db) => new Promise((resolve, reject) => {
      const request = db.transaction("pdfs", "readwrite").objectStore("pdfs").delete(id);
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error || new Error("Could not delete study file."));
    }));
  }

  function formatBytes(bytes) {
    if (!bytes) return "0 B";
    return bytes < 1024 ? `${bytes} B` : bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  function formatDate(date) {
    return new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" }).format(new Date(`${date}T00:00:00`));
  }

  function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(",")[1]);
      reader.onerror = () => reject(reader.error || new Error("Could not read study file for export."));
      reader.readAsDataURL(blob);
    });
  }

  function base64ToBlob(base64, type = "application/pdf") {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return new Blob([bytes], { type });
  }

  async function exportData() {
    const profiles = JSON.parse(JSON.stringify(state.profiles));
    const files = [];
    for (const profile of profiles) for (const course of profile.courses) for (const material of course.materials) {
      const record = await getMaterial(material.id);
      if (record?.blob) files.push({ id: material.id, filename: materialFileName(material), type: record.blob.type || fileMime(material), data: await blobToBase64(record.blob) });
    }
    const backup = { format: "studyflow-backup", version: 3, exportedAt: new Date().toISOString(), state: { ...state, profiles }, files };
    const blob = new Blob([JSON.stringify(backup)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url; link.download = `study-helper-backup-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.append(link); link.click(); link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 30000);
    showToast(`Backup exported with ${files.length} study file${files.length === 1 ? "" : "s"}.`);
  }

  async function importData(file) {
    const parsed = JSON.parse(await file.text());
    const incoming = parsed?.state;
    if (parsed?.format !== "studyflow-backup" || !incoming || !Array.isArray(incoming.profiles) || !incoming.profiles.length) throw new Error("This file is not a valid Studyflow backup.");
    const normalized = incoming.profiles.map((profile) => {
      if (!profile || typeof profile.id !== "string" || typeof profile.name !== "string" || !Array.isArray(profile.courses) || !Array.isArray(profile.notes)) throw new Error("The backup contains an invalid profile.");
      return {
        ...profile,
        dailyPlans: profile.dailyPlans && typeof profile.dailyPlans === "object" ? profile.dailyPlans : {},
        studyDays: Array.isArray(profile.studyDays) ? profile.studyDays : [],
        recentFiles: Array.isArray(profile.recentFiles) ? profile.recentFiles : [],
        focusMinutes: Number.isFinite(profile.focusMinutes) ? profile.focusMinutes : 0,
        photoDataUrl: validProfilePhoto(profile.photoDataUrl),
        notes: profile.notes.map((note) => ({ ...note, color: NOTE_COLORS.includes(note.color) ? note.color : (LEGACY_NOTE_COLORS[note.color] || "butter") })),
        courses: profile.courses.map((course) => {
          if (!course || typeof course.id !== "string" || typeof course.name !== "string" || !Array.isArray(course.topics) || !Array.isArray(course.materials)) throw new Error("The backup contains an invalid course.");
          const normalizedCourse = {
            ...course,
            deadlines: Array.isArray(course.deadlines) ? course.deadlines : (course.examDate ? [{ id: uid(), title: "Exam", date: course.examDate, type: "exam" }] : []),
            topics: course.topics.map((topic) => ({ ...topic, needsRevision: Boolean(topic.needsRevision) })),
            units: Array.isArray(course.units) ? course.units : [],
            shortNotes: typeof course.shortNotes === "string" ? sanitizeRichHtml(course.shortNotes) : "",
            materials: course.materials.map((material) => {
              if (!material || typeof material.id !== "string" || typeof material.name !== "string") throw new Error("The backup contains an invalid study file record.");
              return {
                ...material,
                fileType: isSupportedExtension(material.fileType) ? material.fileType : fileExtension(material),
                fileName: material.fileName || `${material.name}.${fileExtension(material)}`,
                bookmarks: Array.isArray(material.bookmarks) ? material.bookmarks : [],
                summary: typeof material.summary === "string" ? material.summary : "",
                annotated: Boolean(material.annotated)
              };
            })
          };
          ensureCourseUnits(normalizedCourse);
          return normalizedCourse;
        })
      };
    });
    const nextState = {
      profiles: normalized,
      activeProfileId: normalized.some((profile) => profile.id === incoming.activeProfileId) ? incoming.activeProfileId : normalized[0].id,
      dark: Boolean(incoming.dark),
      clock24: Boolean(incoming.clock24),
      workspaceTitle: typeof incoming.workspaceTitle === "string" && incoming.workspaceTitle.trim() && incoming.workspaceTitle.trim() !== "KronoDeck" ? incoming.workspaceTitle.trim() : "",
      focusDuration: [15, 25, 45, 60].includes(incoming.focusDuration) ? incoming.focusDuration : 25
    };
    const fileRecords = parsed.files || parsed.pdfFiles || [];
    if (!Array.isArray(fileRecords)) throw new Error("The backup contains an invalid study file list.");
    for (const fileRecord of fileRecords) {
      if (typeof fileRecord.id !== "string" || typeof fileRecord.data !== "string" || typeof fileRecord.type !== "string") throw new Error("The backup contains an invalid study file entry.");
      const extension = fileRecord.filename?.match(/\.([^.]+)$/)?.[1]?.toLowerCase();
      const knownType = Object.values(FILE_TYPES).some((supported) => supported.mime === fileRecord.type);
      if ((extension && !isSupportedExtension(extension)) || !knownType) throw new Error("The backup contains an unsupported study file.");
      await putMaterial(fileRecord.id, base64ToBlob(fileRecord.data, fileRecord.type));
    }
    state = nextState;
    saveState();
    currentView = "dashboard"; closeModal(); render();
    showToast("Backup restored successfully.");
  }

  function handleAction(action, detailId = null) {
    const profile = activeProfile();
    if (action === "add-course") courseForm();
    if (action === "build-syllabus") {
      const course = profile.courses.find((item) => item.id === activeCourseId);
      if (course) openSyllabusBuilder(course);
    }
    if (action === "add-plan") openPlanForm();
    if (action === "edit-plan") {
      const item = todaysPlan(profile).items.find((planItem) => planItem.id === detailId);
      if (item) openPlanForm(item);
    }
    if (action === "reset-plan") {
      const plan = todaysPlan(profile);
      if (plan.items.length && window.confirm("Mark all of today's tasks as not completed? Your tasks will stay on the plan.")) {
        plan.items.forEach((item) => { item.done = false; });
        saveState(); render();
      }
    }
    if (action === "add-deadline") {
      const course = profile.courses.find((item) => item.id === activeCourseId);
      if (course) openDeadlineForm(course);
    }
    if (action === "toggle-revision-filter") {
      showRevisionOnly = !showRevisionOnly;
      render();
    }
    if (action === "start-timer") startTimer();
    if (action === "pause-timer") pauseTimer();
    if (action === "reset-timer") resetTimer();
    if (action === "edit-course") {
      const course = profile.courses.find((item) => item.id === activeCourseId);
      if (course) courseForm(course);
    }
    if (action === "delete-course") {
      if (window.confirm("Delete this course and its checklist? Saved study files for this course will also be removed.")) {
        const course = profile.courses.find((item) => item.id === activeCourseId);
        if (course) {
          Promise.all(course.materials.map((material) => deleteMaterial(material.id))).catch((error) => { console.error("Could not remove course files.", error); showToast("Some study files could not be removed.", true); });
          Object.values(profile.dailyPlans || {}).forEach((plan) => plan.items?.forEach((item) => {
            if (item.courseId === course.id) { item.courseId = ""; item.topicId = ""; }
          }));
          profile.courses = profile.courses.filter((item) => item.id !== course.id);
          saveState(); setView("courses");
        }
      }
    }
    if (action === "upload-files") $("#file-input")?.click();
    if (action === "share-all-files") {
      const course = profile.courses.find((item) => item.id === activeCourseId);
      if (course) shareAllMaterials(profile, course);
    }
    if (action === "edit-motivation") openModal("A note to your future self", "Write a reminder or a little encouragement to come back to.", `<form><div class="field"><label for="motivation-text">Your personal motivation</label><textarea id="motivation-text" name="motivation" maxlength="320" placeholder="What keeps you moving forward?">${escapeHtml(profile.motivation)}</textarea><span class="field-help">Up to 320 characters. Saved just for this workspace.</span></div><div class="modal-footer"><button type="button" class="secondary-btn" data-close-modal>Cancel</button><button class="primary-btn" type="submit">Save note</button></div></form>`, (data) => { profile.motivation = String(data.get("motivation")).trim(); saveState(); closeModal(); render(); });
    if (action === "add-note") openStickyNoteEditor();
    if (action === "edit-profile") profileForm(profile);
    if (action === "clear-profile-photo") {
      profilePhotoSource = "";
      updateProfilePhotoPreview().catch((error) => { console.error("Could not clear the profile photo preview.", error); showToast("Couldn't update the photo preview.", true); });
    }
    if (action === "new-profile") { closeModal(); profileForm(); }
    if (action === "switch-profile") openProfiles();
    if (action === "edit-workspace-title") openModal("Edit workspace tag", "Study Helper stays as the app name; this optional tag appears beside it.", `<form><div class="field"><label for="workspace-title-input">Workspace tag</label><input id="workspace-title-input" name="title" maxlength="40" value="${escapeHtml(state.workspaceTitle || "")}" placeholder="e.g. Fall semester"></div><div class="modal-footer"><button type="button" class="secondary-btn" data-close-modal>Cancel</button><button class="primary-btn" type="submit">Save tag</button></div></form>`, (data) => {
      const title = String(data.get("title")).trim();
      state.workspaceTitle = title; saveState(); closeModal(); render();
    });
    if (action === "export-data") exportData().catch((error) => { console.error("Could not export backup.", error); showToast("Couldn't export your backup. Check that local file storage is available.", true); });
    if (action === "import-data") $("#import-input")?.click();
    if (action === "install-app") {
      if (!deferredInstallPrompt) { showToast("Install is available from a supported browser's app menu when served over HTTPS or localhost."); return; }
      deferredInstallPrompt.prompt();
      deferredInstallPrompt.userChoice.then((choice) => {
        if (choice.outcome === "accepted") showToast("Study Helper is being installed.");
        deferredInstallPrompt = null;
        const installButton = $("#install-button");
        if (installButton) installButton.hidden = true;
        render();
      }).catch((error) => { console.error("App installation prompt failed.", error); showToast("Couldn't open the install prompt.", true); });
    }
  }

  document.addEventListener("click", (event) => {
    const target = event.target.closest("button,[data-view],.course-card");
    if (!target) return;
    if (target.hasAttribute("data-close-modal")) { closeModal(); return; }
    if (target.dataset.view) { setView(target.dataset.view); return; }
    if (target.classList.contains("course-card")) { activeCourseId = target.dataset.course; courseTab = "overview"; setView("course-detail"); return; }
    if (target.dataset.courseTab) { courseTab = target.dataset.courseTab; render(); return; }
    if (target.dataset.noteWidget) {
      if (target.dataset.noteWidget === "pause") noteRotationPaused = !noteRotationPaused;
      if (target.dataset.noteWidget === "next") rotateFloatingNote();
      if (target.dataset.noteWidget === "pin") pinnedNoteId = pinnedNoteId ? "" : floatingNoteId;
      if (target.dataset.noteWidget === "minimize") noteWidgetMinimized = !noteWidgetMinimized;
      renderFloatingNote();
      return;
    }
    if (target.dataset.editorCommand) {
      const editor = $("#unit-short-note-editor");
      if (editor) {
        editor.focus();
        if (target.dataset.editorCommand === "hiliteColor") document.execCommand("styleWithCSS", false, true);
        document.execCommand(target.dataset.editorCommand, false, target.dataset.editorValue || null);
      }
      return;
    }
    if (target.dataset.addUnitNote) {
      const profile = activeProfile();
      const course = profile.courses.find((item) => item.id === target.dataset.noteCourseId);
      const unit = course?.units.find((item) => item.id === target.dataset.addUnitNote);
      if (course && unit) openUnitShortNoteEditor(course, unit);
      return;
    }
    if (target.dataset.editUnitNote) {
      const profile = activeProfile();
      const course = profile.courses.find((item) => item.id === target.dataset.noteCourseId);
      const unit = course?.units.find((item) => item.id === target.dataset.noteUnitId);
      const note = unit?.notes.find((item) => item.id === target.dataset.editUnitNote);
      if (course && unit && note) openUnitShortNoteEditor(course, unit, note);
      return;
    }
    if (target.dataset.deleteUnitNote) {
      const profile = activeProfile();
      const course = profile.courses.find((item) => item.id === target.dataset.noteCourseId);
      const unit = course?.units.find((item) => item.id === target.dataset.noteUnitId);
      if (unit && window.confirm("Delete this short note?")) {
        unit.notes = unit.notes.filter((item) => item.id !== target.dataset.deleteUnitNote);
        saveState(); render();
      }
      return;
    }
    if (target.hasAttribute("data-builder-add-unit")) {
      const form = target.closest("form");
      if (form) addSyllabusBuilderRow(form);
      return;
    }
    if (target.hasAttribute("data-builder-remove-unit")) {
      const form = target.closest("form");
      const rows = form?.querySelectorAll(".unit-builder-row") || [];
      if (rows.length <= 1) { showToast("Keep at least one unit row in the syllabus builder."); return; }
      target.closest(".unit-builder-row").remove();
      renumberSyllabusBuilder(form);
      return;
    }
    if (target.hasAttribute("data-add-syllabus-unit")) {
      const course = activeProfile().courses.find((item) => item.id === activeCourseId);
      if (course) {
        ensureCourseUnits(course);
        const unit = { id: uid(), title: `Unit ${course.units.length + 1}`, done: false, notes: [] };
        course.units.push(unit);
        courseTab = "syllabus";
        saveState(); render();
        $(`[data-unit-title="${unit.id}"]`)?.focus();
      }
      return;
    }
    if (target.dataset.addUnitTopic) {
      const course = activeProfile().courses.find((item) => item.id === activeCourseId);
      if (course && course.units.some((unit) => unit.id === target.dataset.addUnitTopic)) {
        const topic = { id: uid(), name: "New topic", unitId: target.dataset.addUnitTopic, done: false, needsRevision: false };
        course.topics.push(topic);
        saveState(); render();
        const input = $(`[data-topic-name="${topic.id}"]`);
        if (input) { input.focus(); input.select(); }
      }
      return;
    }
    if (target.dataset.openCourseNotes) {
      activeCourseId = target.dataset.openCourseNotes;
      courseTab = "short-notes";
      setView("course-detail");
      return;
    }
    if (target.dataset.action) { handleAction(target.dataset.action, target.dataset.id); return; }
    if (target.dataset.selectProfile) { state.activeProfileId = target.dataset.selectProfile; saveState(); closeModal(); setView("dashboard"); return; }
    if (target.dataset.deleteUnit) {
      const profile = activeProfile();
      const course = profile.courses.find((item) => item.id === activeCourseId);
      const unit = course?.units.find((item) => item.id === target.dataset.deleteUnit);
      if (course && unit && window.confirm(`Delete "${unit.title}" and its topics?`)) {
        const removedTopicIds = new Set(course.topics.filter((topic) => topic.unitId === unit.id).map((topic) => topic.id));
        course.topics = course.topics.filter((topic) => !removedTopicIds.has(topic.id));
        course.units = course.units.filter((item) => item.id !== unit.id);
        Object.values(profile.dailyPlans || {}).forEach((plan) => plan.items?.forEach((item) => {
          if (item.courseId === course.id && removedTopicIds.has(item.topicId)) item.topicId = "";
        }));
        saveState(); render();
      }
      return;
    }
    if (target.dataset.moveUnit) {
      const course = activeProfile().courses.find((item) => item.id === activeCourseId);
      if (course) {
        const index = course.units.findIndex((unit) => unit.id === target.dataset.moveUnit);
        const nextIndex = index + Number(target.dataset.direction);
        if (index >= 0 && nextIndex >= 0 && nextIndex < course.units.length) {
          [course.units[index], course.units[nextIndex]] = [course.units[nextIndex], course.units[index]];
          saveState(); render();
        }
      }
      return;
    }
    if (target.dataset.moveTopic) {
      const course = activeProfile().courses.find((item) => item.id === activeCourseId);
      const topic = course?.topics.find((item) => item.id === target.dataset.moveTopic);
      if (course && topic) {
        const indexes = course.topics.map((item, index) => item.unitId === topic.unitId ? index : -1).filter((index) => index >= 0);
        const localIndex = indexes.indexOf(course.topics.indexOf(topic));
        const nextIndex = localIndex + Number(target.dataset.direction);
        if (nextIndex >= 0 && nextIndex < indexes.length) {
          const currentIndex = indexes[localIndex];
          const destinationIndex = indexes[nextIndex];
          [course.topics[currentIndex], course.topics[destinationIndex]] = [course.topics[destinationIndex], course.topics[currentIndex]];
          saveState(); render();
        }
      }
      return;
    }
    if (target.dataset.deleteTopic) {
      const course = activeProfile().courses.find((item) => item.id === activeCourseId);
      if (course) {
        const topic = course.topics.find((item) => item.id === target.dataset.deleteTopic);
        const unit = course.units.find((item) => item.id === topic?.unitId);
        if (unit && course.topics.filter((item) => item.unitId === unit.id).length === 1) unit.done = false;
        course.topics = course.topics.filter((topic) => topic.id !== target.dataset.deleteTopic);
        Object.values(activeProfile().dailyPlans || {}).forEach((plan) => plan.items?.forEach((item) => {
          if (item.courseId === course.id && item.topicId === target.dataset.deleteTopic) item.topicId = "";
        }));
        saveState(); render();
      }
      return;
    }
    if (target.dataset.deleteNote) {
      activeProfile().notes = activeProfile().notes.filter((note) => note.id !== target.dataset.deleteNote); saveState(); render(); return;
    }
    if (target.dataset.editNote) {
      const note = activeProfile().notes.find((item) => item.id === target.dataset.editNote);
      if (note) openStickyNoteEditor(note);
      return;
    }
    if (target.dataset.editPlan) { handleAction("edit-plan", target.dataset.editPlan); return; }
    if (target.dataset.deletePlan) {
      const plan = todaysPlan();
      plan.items = plan.items.filter((planItem) => planItem.id !== target.dataset.deletePlan);
      saveState(); render(); return;
    }
    if (target.dataset.toggleRevision) {
      const course = activeProfile().courses.find((item) => item.id === activeCourseId);
      const topic = course?.topics.find((item) => item.id === target.dataset.toggleRevision);
      if (topic) { topic.needsRevision = !topic.needsRevision; saveState(); render(); }
      return;
    }
    if (target.dataset.deleteDeadline) {
      const course = activeProfile().courses.find((item) => item.id === activeCourseId);
      if (course) {
        const deleted = (course.deadlines || []).find((deadline) => deadline.id === target.dataset.deleteDeadline);
        course.deadlines = (course.deadlines || []).filter((deadline) => deadline.id !== target.dataset.deleteDeadline);
        if (deleted?.type === "exam" && deleted.date === course.examDate) {
          const nextExam = course.deadlines.find((deadline) => deadline.type === "exam");
          course.examDate = nextExam?.date || "";
          course.primaryExamDeadlineId = nextExam?.id || "";
        }
        saveState(); render();
      }
      return;
    }
    if (target.dataset.noteColor) {
      const note = activeProfile().notes.find((item) => item.id === target.dataset.noteId);
      if (note) { note.color = target.dataset.noteColor; saveState(); target.closest(".note-card").className = `note-card ${note.color}`; }
      return;
    }
    if (target.dataset.previewMaterial) {
      const course = activeProfile().courses.find((item) => item.id === activeCourseId);
      const material = course?.materials.find((item) => item.id === target.dataset.previewMaterial);
      if (course && material) openFilePreview(course, material);
      return;
    }
    if (target.dataset.openMaterial || target.dataset.openRecent) {
      const profile = activeProfile();
      const courseId = target.dataset.courseId || activeCourseId;
      const course = profile.courses.find((item) => item.id === courseId);
      const materialId = target.dataset.openMaterial || target.dataset.openRecent;
      const material = course?.materials.find((item) => item.id === materialId);
      if (course && material) openInDeviceApp(profile, course, material);
      return;
    }
    if (target.dataset.resyncMaterial) {
      const input = $("#resync-file-input");
      input.dataset.materialId = target.dataset.resyncMaterial;
      input.click();
      return;
    }
    if (target.dataset.editMaterialNotes) {
      const course = activeProfile().courses.find((item) => item.id === activeCourseId);
      const material = course?.materials.find((item) => item.id === target.dataset.editMaterialNotes);
      if (material) editMaterialNotes(material);
      return;
    }
    if (target.dataset.shareMaterial) {
      const profile = activeProfile();
      const course = profile.courses.find((item) => item.id === activeCourseId);
      const material = course?.materials.find((item) => item.id === target.dataset.shareMaterial);
      if (course && material) shareMaterial(profile, course, material);
      return;
    }
    if (target.dataset.renameMaterial) {
      const course = activeProfile().courses.find((item) => item.id === activeCourseId);
      const material = course?.materials.find((item) => item.id === target.dataset.renameMaterial);
      if (!material) return;
      openModal("Rename study file", "Change its display name; the original file and extension stay intact.", `<form><div class="field"><label for="material-name">Material name</label><input id="material-name" name="name" maxlength="120" required value="${escapeHtml(material.name)}"></div><div class="modal-footer"><button type="button" class="secondary-btn" data-close-modal>Cancel</button><button class="primary-btn" type="submit">Save name</button></div></form>`, (data) => {
        const name = String(data.get("name")).trim();
        if (name) { material.name = name; saveState(); closeModal(); render(); }
      });
      return;
    }
    if (target.dataset.deleteMaterial) {
      const profile = activeProfile();
      const course = profile.courses.find((item) => item.id === activeCourseId);
      const material = course?.materials.find((item) => item.id === target.dataset.deleteMaterial);
      if (course && material && window.confirm(`Delete "${material.name}"?`)) {
        deleteMaterial(material.id).then(() => {
          course.materials = course.materials.filter((item) => item.id !== material.id);
          profile.recentFiles = (profile.recentFiles || []).filter((item) => item.materialId !== material.id);
          saveState(); render(); showToast("Study file deleted.");
        }).catch((error) => { console.error("Could not delete study file.", error); showToast("Couldn't delete this file.", true); });
      }
    }
  });

  document.addEventListener("change", (event) => {
    const target = event.target;
    if (target.id === "profile-photo-file" && target.files?.length) {
      const file = target.files[0];
      target.value = "";
      if (!file.type.startsWith("image/")) { showToast("Choose an image file for your profile photo.", true); return; }
      if (file.size > 8 * 1024 * 1024) { showToast("Choose a profile photo smaller than 8 MB.", true); return; }
      const saveButton = $("#profile-save-button");
      if (saveButton) saveButton.disabled = true;
      const reader = new FileReader();
      reader.onload = () => {
        profilePhotoSource = String(reader.result || "");
        updateProfilePhotoPreview().catch((error) => {
          console.error("Could not crop the profile photo.", error);
          showToast("Couldn't crop this image. Try another photo.", true);
        }).finally(() => { if (saveButton) saveButton.disabled = false; });
      };
      reader.onerror = () => {
        if (saveButton) saveButton.disabled = false;
        console.error("Could not read the profile photo.", reader.error);
        showToast("Couldn't read this image file.", true);
      };
      reader.readAsDataURL(file);
    }
    if (target.id === "profile-photo-zoom" && profilePhotoSource) {
      const saveButton = $("#profile-save-button");
      if (saveButton) saveButton.disabled = true;
      updateProfilePhotoPreview().catch((error) => {
        console.error("Could not update the profile photo crop.", error);
        showToast("Couldn't update the photo crop.", true);
      }).finally(() => { if (saveButton) saveButton.disabled = false; });
    }
    if (target.matches("[data-plan-toggle]")) {
      const planItem = todaysPlan().items.find((item) => item.id === target.dataset.planToggle);
      if (planItem) {
        planItem.done = target.checked;
        if (planItem.topicId) {
          const course = activeProfile().courses.find((item) => item.id === planItem.courseId);
          const topic = course?.topics.find((item) => item.id === planItem.topicId);
          if (topic) topic.done = target.checked;
        }
        if (target.checked) recordStudyDay();
        saveState(); render();
      }
    }
    if (target.id === "plan-course") {
      const customWrap = $("#custom-subject-wrap");
      if (customWrap) customWrap.classList.toggle("is-hidden", Boolean(target.value));
    }
    if (target.id === "focus-duration") {
      const duration = Number(target.value);
      if ([15, 25, 45, 60].includes(duration)) {
        state.focusDuration = duration;
        timerSeconds = duration * 60;
        saveState(); render();
      }
    }
    if (target.id === "focus-course" || target.id === "focus-course-widget") {
      state.focusCourseId = target.value;
      saveState();
    }
    if (target.matches("[data-topic-toggle]")) {
      const course = activeProfile().courses.find((item) => item.id === activeCourseId);
      const topic = course?.topics.find((item) => item.id === target.dataset.topicToggle);
      if (topic) {
        topic.done = target.checked;
        const unit = course.units.find((item) => item.id === topic.unitId);
        if (unit) {
          const unitTopics = course.topics.filter((item) => item.unitId === unit.id);
          unit.done = unitTopics.length > 0 && unitTopics.every((item) => item.done);
        }
        if (target.checked) recordStudyDay();
        saveState(); render();
      }
    }
    if (target.matches("[data-unit-toggle]")) {
      const course = activeProfile().courses.find((item) => item.id === activeCourseId);
      const unit = course?.units.find((item) => item.id === target.dataset.unitToggle);
      if (course && unit) {
        unit.done = target.checked;
        course.topics.filter((topic) => topic.unitId === unit.id).forEach((topic) => { topic.done = target.checked; });
        if (target.checked) recordStudyDay();
        saveState(); render();
      }
    }
    if (target.matches("[data-unit-title]")) {
      const course = activeProfile().courses.find((item) => item.id === activeCourseId);
      const unit = course?.units.find((item) => item.id === target.dataset.unitTitle);
      if (unit) {
        const title = target.value.trim();
        if (title) unit.title = title;
        saveState(); render();
      }
    }
    if (target.matches("[data-topic-name]")) {
      const course = activeProfile().courses.find((item) => item.id === activeCourseId);
      const topic = course?.topics.find((item) => item.id === target.dataset.topicName);
      if (topic) {
        const name = target.value.trim();
        if (name) topic.name = name;
        saveState(); render();
      }
    }
    if (target.id === "material-type-filter") {
      materialTypeFilter = target.value;
      renderCourseDetail();
    }
    if (target.id === "file-input" && target.files?.length) {
      const files = Array.from(target.files);
      const course = activeProfile().courses.find((item) => item.id === activeCourseId);
      target.value = "";
      if (!course) return;
      (async () => {
        let added = 0;
        for (const file of files) {
          const extension = file.name.match(/\.([^.]+)$/)?.[1]?.toLowerCase();
          if (!isSupportedExtension(extension)) {
            showToast(`"${file.name}" isn't a supported study file.`, true);
            continue;
          }
          const id = uid();
          const storedBlob = new Blob([file], { type: FILE_TYPES[extension].mime });
          await putMaterial(id, storedBlob);
          course.materials.push({
            id,
            name: file.name.replace(/\.[^.]+$/, ""),
            fileName: file.name,
            fileType: extension,
            size: file.size,
            annotated: false,
            bookmarks: [],
            summary: ""
          });
          added += 1;
        }
        if (added) {
          saveState(); render();
          showToast(`${added} study file${added === 1 ? "" : "s"} added to the vault.`);
        }
      })().catch((error) => {
        console.error("Could not save study files.", error);
        showToast("Couldn't store these files. Check your browser's available storage.", true);
      });
    }
    if (target.id === "resync-file-input" && target.files?.length) {
      const file = target.files[0];
      const materialId = target.dataset.materialId;
      const course = activeProfile().courses.find((item) => item.id === activeCourseId);
      const material = course?.materials.find((item) => item.id === materialId);
      target.value = "";
      target.dataset.materialId = "";
      if (!course || !material) return;
      const extension = file.name.match(/\.([^.]+)$/)?.[1]?.toLowerCase();
      if (!extension || extension !== fileExtension(material)) {
        showToast(`Choose an annotated file with the same .${fileExtension(material)} extension.`, true);
        return;
      }
      putMaterial(material.id, new Blob([file], { type: FILE_TYPES[extension].mime })).then(() => {
        material.fileName = file.name;
        material.fileType = extension;
        material.size = file.size;
        material.annotated = true;
        material.updatedAt = new Date().toISOString();
        saveState(); render(); showToast("Annotated file updated in your vault.");
      }).catch((error) => {
        console.error("Could not update annotated file.", error);
        showToast("Couldn't update this file. Check your browser's available storage.", true);
      });
    }
    if (target.id === "import-input" && target.files?.length) {
      const file = target.files[0]; target.value = "";
      if (!window.confirm("Importing will replace all Study Helper profiles currently in this browser. Continue?")) return;
      importData(file).catch((error) => { console.error("Could not import backup.", error); showToast(error.message || "Couldn't import this backup.", true); });
    }
  });

  document.addEventListener("input", (event) => {
    const target = event.target;
    if (target.matches(".builder-unit-title,.builder-unit-topics")) {
      const form = target.closest("form");
      const rows = form ? Array.from(form.querySelectorAll(".unit-builder-row")) : [];
      const last = rows[rows.length - 1];
      if (last && last.contains(target) && (last.querySelector(".builder-unit-title").value.trim() || last.querySelector(".builder-unit-topics").value.trim())) {
        addSyllabusBuilderRow(form);
      }
      return;
    }
    if (target.id === "material-search") {
      materialQuery = target.value;
      const cursorPosition = target.selectionStart;
      renderCourseDetail();
      const search = $("#material-search");
      if (search) { search.focus(); search.setSelectionRange(cursorPosition, cursorPosition); }
      return;
    }
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && $("#modal-backdrop").classList.contains("open")) closeModal();
    if ((event.key === "Enter" || event.key === " ") && event.target.matches(".course-card")) { event.preventDefault(); activeCourseId = event.target.dataset.course; courseTab = "overview"; setView("course-detail"); }
  });

  document.addEventListener("mousedown", (event) => {
    if (event.target.closest("[data-editor-command]")) event.preventDefault();
  });

  $("#modal-backdrop").addEventListener("click", (event) => { if (event.target === $("#modal-backdrop")) closeModal(); });
  $("#profile-switcher").addEventListener("click", openProfiles);
  $("#clock-format").addEventListener("click", () => { state.clock24 = !state.clock24; saveState(); syncClock(); });
  $("#install-button").addEventListener("click", () => handleAction("install-app"));
  $("#top-avatar").addEventListener("click", () => profileForm(activeProfile()));
  $("#theme-toggle").addEventListener("click", () => { state.dark = !state.dark; saveState(); });
  $("#top-theme").addEventListener("click", () => { state.dark = !state.dark; saveState(); });
  $("#mobile-menu").addEventListener("click", () => { $("#sidebar").classList.add("mobile-open"); $("#sidebar-scrim").classList.add("open"); });
  $("#sidebar-scrim").addEventListener("click", () => { $("#sidebar").classList.remove("mobile-open"); $("#sidebar-scrim").classList.remove("open"); });
  $("#copy-email").addEventListener("click", async () => {
    const email = $("#contact-email").textContent;
    try {
      await navigator.clipboard.writeText(email);
      showToast("Email address copied.");
    } catch (error) {
      const fallback = document.createElement("textarea");
      fallback.value = email;
      fallback.setAttribute("readonly", "");
      fallback.style.position = "fixed";
      fallback.style.opacity = "0";
      document.body.append(fallback);
      fallback.select();
      const copied = document.execCommand("copy");
      fallback.remove();
      if (copied) showToast("Email address copied.");
      else { console.error("Clipboard copy is unavailable.", error); showToast("Couldn't copy the email address.", true); }
    }
  });
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    deferredInstallPrompt = event;
    $("#install-button").hidden = false;
    const settingsInstall = $("#settings-install");
    if (settingsInstall) settingsInstall.hidden = false;
  });
  window.addEventListener("appinstalled", () => {
    deferredInstallPrompt = null;
    $("#install-button").hidden = true;
    showToast("Study Helper has been installed.");
  });

  updateShell();
  render();
  syncClock();
  window.setInterval(syncClock, 1000);
  window.setInterval(() => { if (!noteRotationPaused && !pinnedNoteId) rotateFloatingNote(); }, 15000);
})();
