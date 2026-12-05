/* Studyflow keeps profile data in localStorage and PDF blobs in IndexedDB. */
(() => {
  "use strict";

  const STORAGE_KEY = "studyflow:data:v1";
  const DB_NAME = "studyflow-materials";
  const DB_VERSION = 1;
  const COURSE_COLORS = ["#7162e8", "#3bb58a", "#ef9b4b", "#ec6b86", "#469ed3", "#9d70cf"];
  const NOTE_COLORS = ["yellow", "pink", "blue", "green"];
  const $ = (selector, root = document) => root.querySelector(selector);
  const page = $("#page-content");
  let state = loadState();
  let currentView = "dashboard";
  let activeCourseId = null;
  let pdfObjectUrl = null;
  let dbPromise;

  function uid() {
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
  }

  function newProfile(name = "Student", term = "My semester") {
    return { id: uid(), name, term, motivation: "You don't have to be perfect. Just keep showing up.", courses: [], notes: [] };
  }

  function loadState() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
      if (saved && Array.isArray(saved.profiles) && saved.profiles.length) {
        const profiles = saved.profiles.map((profile) => ({
          ...profile,
          courses: Array.isArray(profile.courses) ? profile.courses.map((course) => ({
            ...course,
            topics: Array.isArray(course.topics) ? course.topics : [],
            materials: Array.isArray(course.materials) ? course.materials : []
          })) : [],
          notes: Array.isArray(profile.notes) ? profile.notes : []
        }));
        return { profiles, activeProfileId: profiles.some((p) => p.id === saved.activeProfileId) ? saved.activeProfileId : profiles[0].id, dark: Boolean(saved.dark) };
      }
    } catch (error) {
      console.error("Could not read saved Studyflow data.", error);
    }
    const profile = newProfile();
    return { profiles: [profile], activeProfileId: profile.id, dark: false };
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (error) {
      showToast("Couldn't save changes. Your browser storage may be full.", true);
      console.error("Could not save Studyflow data.", error);
    }
    updateShell();
  }

  function activeProfile() {
    return state.profiles.find((profile) => profile.id === state.activeProfileId) || state.profiles[0];
  }

  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
  }

  function courseProgress(course) {
    if (!course.topics.length) return 0;
    return Math.round(course.topics.filter((topic) => topic.done).length / course.topics.length * 100);
  }

  function overallProgress(profile = activeProfile()) {
    const topics = profile.courses.flatMap((course) => course.topics);
    return topics.length ? Math.round(topics.filter((topic) => topic.done).length / topics.length * 100) : 0;
  }

  function updateShell() {
    const profile = activeProfile();
    $("#profile-name").textContent = profile.name;
    $("#profile-term").textContent = profile.term;
    $("#profile-avatar").textContent = (profile.name || "S").trim().charAt(0).toUpperCase();
    $("#top-avatar").textContent = (profile.name || "S").trim().charAt(0).toUpperCase();
    $("#course-count").textContent = profile.courses.length;
    $("#today-label").textContent = new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric" }).format(new Date());
    document.body.classList.toggle("dark", state.dark);
    $("#theme-label").textContent = state.dark ? "Light mode" : "Dark mode";
    $("#theme-icon").textContent = state.dark ? "☼" : "☾";
    $("#top-theme").textContent = state.dark ? "☾" : "☼";
    document.querySelectorAll(".nav-link").forEach((link) => link.classList.toggle("active", link.dataset.view === currentView || (currentView === "course-detail" && link.dataset.view === "courses")));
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
    const remaining = course.topics.length - course.topics.filter((topic) => topic.done).length;
    return `<article class="course-card" data-course="${escapeHtml(course.id)}" tabindex="0" role="button" aria-label="Open ${escapeHtml(course.name)}">
      <span class="card-chevron">↗</span><div class="course-top"><span class="course-dot" style="background:${escapeHtml(course.color)}"></span><div><div class="course-title">${escapeHtml(course.name)}</div><div class="course-term">${escapeHtml(course.term || activeProfile().term)}</div></div></div>
      <div class="course-percent">${pct}<small>% complete</small></div>${progressBar(pct, course.color)}
      <div class="course-foot"><span>${remaining} topic${remaining === 1 ? "" : "s"} left</span><span>${course.topics.length} total</span></div></article>`;
  }

  function alertsMarkup(profile) {
    const alerts = [];
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    profile.courses.forEach((course) => {
      const pctLeft = 100 - courseProgress(course);
      if (course.topics.length && pctLeft >= 70) alerts.push({ urgent: pctLeft >= 85, icon: "◷", title: `${course.name}: ${pctLeft}% remaining`, body: "A little focused time today can make a big difference." });
      if (course.examDate) {
        const exam = new Date(`${course.examDate}T00:00:00`);
        const days = Math.ceil((exam - today) / 86400000);
        if (days >= 0 && days <= 14) alerts.push({ urgent: days <= 3, icon: "⚑", title: days === 0 ? `${course.name} exam is today` : `${course.name} exam in ${days} day${days === 1 ? "" : "s"}`, body: `${pctLeft}% of this course is still left to review.` });
      }
    });
    if (!profile.courses.length) return `<div class="quiet-state">Add a course to get personalized progress reminders here.</div>`;
    if (!alerts.length) {
      const pctLeft = 100 - overallProgress(profile);
      return `<div class="quiet-state">${profile.courses.some((course) => course.topics.length) ? `You're building good momentum — ${pctLeft}% of your tracked syllabus remains.` : "Add syllabus topics to start receiving smart progress reminders."}</div>`;
    }
    return `<div class="alert-stack">${alerts.slice(0, 4).map((alert) => `<div class="smart-alert${alert.urgent ? " urgent" : ""}"><span class="alert-icon">${alert.icon}</span><div class="alert-copy"><strong>${escapeHtml(alert.title)}</strong><span>${escapeHtml(alert.body)}</span></div></div>`).join("")}</div>`;
  }

  function renderDashboard() {
    const profile = activeProfile();
    const totalTopics = profile.courses.reduce((total, course) => total + course.topics.length, 0);
    const doneTopics = profile.courses.reduce((total, course) => total + course.topics.filter((topic) => topic.done).length, 0);
    const nextExam = profile.courses.filter((course) => course.examDate && new Date(`${course.examDate}T23:59:59`) >= new Date()).sort((a, b) => a.examDate.localeCompare(b.examDate))[0];
    page.innerHTML = `<div class="page-heading"><div><div class="eyebrow">YOUR STUDY SPACE</div><h1>Good ${getGreeting()}, ${escapeHtml(profile.name.split(/\s+/)[0])} <span aria-hidden="true">✦</span></h1><p>One step at a time. Here's how your learning is going.</p></div><button class="primary-btn" type="button" data-action="add-course"><span class="plus">＋</span> Add a course</button></div>
      <section class="stats-grid" aria-label="Study statistics">
        <article class="stat-card"><div><div class="stat-label">OVERALL PROGRESS</div><div class="stat-value">${overallProgress(profile)}%</div><div class="stat-sub">${doneTopics} of ${totalTopics} topics completed</div></div><span class="stat-icon">◉</span></article>
        <article class="stat-card"><div><div class="stat-label">ACTIVE COURSES</div><div class="stat-value">${profile.courses.length}</div><div class="stat-sub">${profile.courses.length ? "Keep your momentum going" : "Your journey starts here"}</div></div><span class="stat-icon green">▤</span></article>
        <article class="stat-card"><div><div class="stat-label">NEXT EXAM</div><div class="stat-value">${nextExam ? daysUntil(nextExam.examDate) : "—"}</div><div class="stat-sub">${nextExam ? escapeHtml(nextExam.name) : "No exam dates set"}</div></div><span class="stat-icon orange">♧</span></article>
      </section>
      <section class="dashboard-grid">
        <article class="panel"><div class="panel-heading"><h2>Your motivation</h2><span style="color:var(--purple);font-size:16px">✳</span></div><div class="motivation-box"><div class="motivation-kicker">A NOTE TO YOURSELF</div><div class="motivation-text">${escapeHtml(profile.motivation || "What keeps you going? Add a reminder for your future self.")}</div><button class="motivation-edit" type="button" data-action="edit-motivation">✎ &nbsp;Edit your note</button></div></article>
        <article class="panel"><div class="panel-heading"><h2>Smart reminders</h2><span style="font-size:15px">◷</span></div>${alertsMarkup(profile)}</article>
      </section>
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

  function renderCourseDetail() {
    const profile = activeProfile();
    const course = profile.courses.find((item) => item.id === activeCourseId);
    if (!course) { setView("courses"); return; }
    const pct = courseProgress(course);
    const done = course.topics.filter((topic) => topic.done).length;
    const topics = course.topics.length ? `<div class="topic-list">${course.topics.map((topic) => `<div class="topic-row${topic.done ? " is-done" : ""}"><input class="topic-check" type="checkbox" data-topic-toggle="${escapeHtml(topic.id)}" ${topic.done ? "checked" : ""} aria-label="Mark ${escapeHtml(topic.name)} complete"><span class="topic-name">${escapeHtml(topic.name)}</span><button class="topic-delete" type="button" data-delete-topic="${escapeHtml(topic.id)}" aria-label="Delete topic">×</button></div>`).join("")}</div>` : `<div class="quiet-state">No syllabus topics yet. Add a topic to start tracking your progress.</div>`;
    const materials = course.materials.length ? `<div class="materials-list">${course.materials.map((material) => `<div class="material-row"><span class="pdf-icon">PDF</span><div class="material-info"><strong>${escapeHtml(material.name)}</strong><small>${escapeHtml(formatBytes(material.size || 0))}</small></div><button class="material-action" type="button" data-view-pdf="${escapeHtml(material.id)}">View</button><button class="material-action" type="button" data-rename-pdf="${escapeHtml(material.id)}">Rename</button><button class="material-delete" type="button" data-delete-pdf="${escapeHtml(material.id)}" aria-label="Delete PDF">×</button></div>`).join("")}</div>` : `<div class="quiet-state">Your course library is empty. Upload lecture slides or notes as PDF files.</div>`;
    page.innerHTML = `<div class="course-detail-header"><button class="back-button" type="button" data-view="courses" aria-label="Back to courses">←</button><div class="course-dot" style="width:12px;height:12px;background:${escapeHtml(course.color)}"></div><div class="detail-title"><h1>${escapeHtml(course.name)}</h1><p>${escapeHtml(course.term || profile.term)}${course.examDate ? ` · Exam ${escapeHtml(formatDate(course.examDate))}` : ""}</p></div><div class="detail-actions"><button class="secondary-btn" type="button" data-action="edit-course">Edit</button><button class="secondary-btn" type="button" data-action="delete-course">Delete</button></div></div>
      <section class="detail-overview"><article class="panel detail-progress"><div class="gauge" style="--pct:${pct}%;--gauge-color:${escapeHtml(course.color)}"><div class="gauge-inner">${pct}%<small>complete</small></div></div><div class="progress-caption">${done} of ${course.topics.length} topics completed</div></article><article class="panel"><div class="panel-heading"><h2>Course snapshot</h2><span class="course-dot" style="background:${escapeHtml(course.color)}"></span></div>${progressBar(pct, course.color)}<div class="course-foot"><span>${course.topics.length - done} topics remaining</span><span>${course.topics.length} topics total</span></div>${course.examDate ? `<div class="quiet-state" style="margin-top:15px">Exam day: <strong>${escapeHtml(formatDate(course.examDate))}</strong> · ${escapeHtml(daysUntil(course.examDate))} to go</div>` : `<div class="quiet-state" style="margin-top:15px">Set an exam date to see reminders as the day gets closer.</div>`}</article></section>
      <section class="detail-main"><article class="panel"><div class="panel-heading"><h2>Syllabus checklist</h2><button class="primary-btn" style="padding:8px 10px" type="button" data-action="add-topic">＋ Add topic</button></div>${topics}</article><article class="panel"><div class="panel-heading"><h2>PDF material vault</h2><button class="primary-btn" style="padding:8px 10px" type="button" data-action="upload-pdf">＋ Upload</button><input id="pdf-input" type="file" accept="application/pdf,.pdf" hidden></div>${materials}</article></section>`;
  }

  function renderNotes() {
    const profile = activeProfile();
    page.innerHTML = `<div class="page-heading"><div><div class="eyebrow">QUICK THOUGHTS, ALL IN ONE PLACE</div><h1>Sticky notes</h1><p>Jot down a formula, a reminder, or something to remember later.</p></div><button class="primary-btn" type="button" data-action="add-note"><span class="plus">＋</span> New note</button></div>
      ${profile.notes.length ? `<section class="notes-grid">${profile.notes.map((note) => `<article class="note-card ${NOTE_COLORS.includes(note.color) ? note.color : "yellow"}" data-note-card="${escapeHtml(note.id)}"><textarea data-note-text="${escapeHtml(note.id)}" placeholder="Write a quick note..." aria-label="Sticky note">${escapeHtml(note.text)}</textarea><div class="note-tools"><span class="note-date">Saved automatically</span><span class="note-colors">${NOTE_COLORS.map((color) => `<button class="color-pick ${color}" type="button" data-note-color="${color}" data-note-id="${escapeHtml(note.id)}" aria-label="${color} note"></button>`).join("")}<button class="note-delete" type="button" data-delete-note="${escapeHtml(note.id)}" aria-label="Delete note">×</button></span></div></article>`).join("")}</section>` : `<div class="empty-state"><div class="empty-symbol">▧</div><h3>A space for the little things</h3><p>Keep quick formulas, to-dos, and exam reminders close at hand.</p><button class="primary-btn" type="button" data-action="add-note"><span class="plus">＋</span>Write a note</button></div>`}`;
  }

  function renderSettings() {
    const profile = activeProfile();
    page.innerHTML = `<div class="page-heading"><div><div class="eyebrow">YOUR STUDYFLOW</div><h1>Settings & backup</h1><p>Personalize your workspace and keep a copy of your data.</p></div></div>
      <section class="settings-grid"><article class="setting-card"><h2>Student profile</h2><p>Make this workspace yours. Your name and academic term appear across your dashboard.</p><button class="secondary-btn" type="button" data-action="edit-profile">Edit profile</button><div class="quiet-state" style="margin-top:15px"><strong>${escapeHtml(profile.name)}</strong><br>${escapeHtml(profile.term)}</div></article>
      <article class="setting-card"><h2>Workspace profiles</h2><p>Keep separate progress for different semesters, classes, or students using this browser.</p><div class="setting-actions"><button class="secondary-btn" type="button" data-action="switch-profile">Switch profile</button><button class="primary-btn" type="button" data-action="new-profile">＋ New profile</button></div><div class="quiet-state" style="margin-top:15px">${state.profiles.length} workspace${state.profiles.length === 1 ? "" : "s"} on this device</div></article>
      <article class="setting-card"><h2>Export your data</h2><p>Download a JSON backup of your profiles, courses, checklists, notes, settings, and saved PDFs.</p><button class="primary-btn" type="button" data-action="export-data">↓ &nbsp;Export backup</button></article>
      <article class="setting-card"><h2>Import a backup</h2><p>Restore Studyflow from a JSON backup. This replaces the profiles currently saved in this browser.</p><button class="secondary-btn" type="button" data-action="import-data">↑ &nbsp;Choose backup file</button><input id="import-input" type="file" accept="application/json,.json" hidden></article></section>`;
  }

  function render() {
    const labels = { dashboard: "Dashboard", courses: "My courses", "course-detail": "Course details", notes: "Sticky notes", settings: "Settings & backup" };
    $("#breadcrumb-current").textContent = labels[currentView] || "Dashboard";
    if (currentView === "courses") renderCourses();
    else if (currentView === "course-detail") renderCourseDetail();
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

  function closeModal() {
    $("#modal-backdrop").classList.remove("open");
    $("#modal-backdrop").setAttribute("aria-hidden", "true");
    $("#modal-card").innerHTML = "";
    if (pdfObjectUrl) { URL.revokeObjectURL(pdfObjectUrl); pdfObjectUrl = null; }
  }

  function profileForm(profile = null) {
    openModal(profile ? "Edit your profile" : "Create a workspace", "Your academic setup is personal. Change it whenever you like.", `<form><div class="field"><label for="profile-name-input">Your name</label><input id="profile-name-input" name="name" maxlength="60" required value="${escapeHtml(profile?.name || "")}" placeholder="e.g. Alex Morgan"></div><div class="field"><label for="profile-term-input">Semester or class</label><input id="profile-term-input" name="term" maxlength="80" required value="${escapeHtml(profile?.term || "")}" placeholder="e.g. Fall semester · Year 2"></div><div class="modal-footer"><button type="button" class="secondary-btn" data-close-modal>Cancel</button><button class="primary-btn" type="submit">${profile ? "Save changes" : "Create workspace"}</button></div></form>`, (data) => {
      const name = String(data.get("name")).trim();
      const term = String(data.get("term")).trim();
      if (!name || !term) return;
      if (profile) { profile.name = name; profile.term = term; }
      else { const created = newProfile(name, term); state.profiles.push(created); state.activeProfileId = created.id; currentView = "dashboard"; }
      saveState(); closeModal(); render();
    });
  }

  function courseForm(course = null) {
    const profile = activeProfile();
    openModal(course ? "Edit course" : "Add a course", "Add a subject and make it your own.", `<form><div class="field"><label for="course-name">Course name</label><input id="course-name" name="name" maxlength="80" required value="${escapeHtml(course?.name || "")}" placeholder="e.g. Data Structures"></div><div class="form-grid"><div class="field"><label for="course-term">Class or semester</label><input id="course-term" name="term" maxlength="80" value="${escapeHtml(course?.term || profile.term)}" placeholder="${escapeHtml(profile.term)}"></div><div class="field"><label for="course-exam">Exam date <span style="font-weight:400">(optional)</span></label><input id="course-exam" name="examDate" type="date" value="${escapeHtml(course?.examDate || "")}"></div></div><div class="field"><label for="course-color">Course color</label><input id="course-color" name="color" type="color" value="${escapeHtml(course?.color || COURSE_COLORS[profile.courses.length % COURSE_COLORS.length])}"></div><div class="modal-footer"><button type="button" class="secondary-btn" data-close-modal>Cancel</button><button class="primary-btn" type="submit">${course ? "Save changes" : "Add course"}</button></div></form>`, (data) => {
      const name = String(data.get("name")).trim();
      if (!name) return;
      const values = { name, term: String(data.get("term")).trim() || profile.term, examDate: String(data.get("examDate")), color: String(data.get("color")) };
      if (course) Object.assign(course, values);
      else profile.courses.push({ id: uid(), ...values, topics: [], materials: [] });
      saveState(); closeModal(); render();
    });
  }

  function openProfiles() {
    const options = state.profiles.map((profile) => `<button class="profile-option${profile.id === state.activeProfileId ? " selected" : ""}" type="button" data-select-profile="${escapeHtml(profile.id)}"><span class="avatar">${escapeHtml(profile.name.trim().charAt(0).toUpperCase())}</span><span><strong>${escapeHtml(profile.name)}</strong><small>${escapeHtml(profile.term)}</small></span>${profile.id === state.activeProfileId ? '<span class="checkmark">✓</span>' : ""}</button>`).join("");
    openModal("Switch workspace", "Each workspace keeps its own courses and notes.", `<div class="profile-list">${options}</div><button class="primary-btn" type="button" data-action="new-profile">＋ Create another workspace</button>`);
  }

  function openPdf(course, material) {
    getMaterial(material.id).then((record) => {
      if (!record || !record.blob) { showToast("This PDF isn't available in local storage.", true); return; }
      if (pdfObjectUrl) URL.revokeObjectURL(pdfObjectUrl);
      pdfObjectUrl = URL.createObjectURL(record.blob);
      openModal(material.name, "Stored privately in this browser.", `<iframe class="modal-pdf" title="${escapeHtml(material.name)}" src="${pdfObjectUrl}"></iframe>`, null, { wide: true });
    }).catch((error) => { console.error("Could not open PDF.", error); showToast("Couldn't open this PDF.", true); });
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
      request.onerror = () => reject(request.error || new Error("Could not save PDF."));
    }));
  }

  function getMaterial(id) {
    return openDb().then((db) => new Promise((resolve, reject) => {
      const request = db.transaction("pdfs", "readonly").objectStore("pdfs").get(id);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error("Could not read PDF."));
    }));
  }

  function deleteMaterial(id) {
    return openDb().then((db) => new Promise((resolve, reject) => {
      const request = db.transaction("pdfs", "readwrite").objectStore("pdfs").delete(id);
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error || new Error("Could not delete PDF."));
    }));
  }

  function formatBytes(bytes) {
    if (!bytes) return "PDF file";
    return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  function formatDate(date) {
    return new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" }).format(new Date(`${date}T00:00:00`));
  }

  function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(",")[1]);
      reader.onerror = () => reject(reader.error || new Error("Could not read PDF for export."));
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
      if (record?.blob) files.push({ id: material.id, type: record.blob.type || "application/pdf", data: await blobToBase64(record.blob) });
    }
    const backup = { format: "studyflow-backup", version: 1, exportedAt: new Date().toISOString(), state: { ...state, profiles }, pdfFiles: files };
    const blob = new Blob([JSON.stringify(backup)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url; link.download = `studyflow-backup-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.append(link); link.click(); link.remove(); URL.revokeObjectURL(url);
    showToast(`Backup exported with ${files.length} PDF${files.length === 1 ? "" : "s"}.`);
  }

  async function importData(file) {
    const parsed = JSON.parse(await file.text());
    const incoming = parsed?.state;
    if (parsed?.format !== "studyflow-backup" || !incoming || !Array.isArray(incoming.profiles) || !incoming.profiles.length) throw new Error("This file is not a valid Studyflow backup.");
    const normalized = incoming.profiles.map((profile) => {
      if (!profile || typeof profile.id !== "string" || typeof profile.name !== "string" || !Array.isArray(profile.courses) || !Array.isArray(profile.notes)) throw new Error("The backup contains an invalid profile.");
      return { ...profile, courses: profile.courses.map((course) => {
        if (!course || typeof course.id !== "string" || typeof course.name !== "string" || !Array.isArray(course.topics) || !Array.isArray(course.materials)) throw new Error("The backup contains an invalid course.");
        return course;
      }) };
    });
    const nextState = { profiles: normalized, activeProfileId: normalized.some((profile) => profile.id === incoming.activeProfileId) ? incoming.activeProfileId : normalized[0].id, dark: Boolean(incoming.dark) };
    for (const fileRecord of parsed.pdfFiles || []) {
      if (typeof fileRecord.id !== "string" || typeof fileRecord.data !== "string") throw new Error("The backup contains an invalid PDF entry.");
      await putMaterial(fileRecord.id, base64ToBlob(fileRecord.data, fileRecord.type));
    }
    state = nextState;
    saveState();
    currentView = "dashboard"; closeModal(); render();
    showToast("Backup restored successfully.");
  }

  function handleAction(action) {
    const profile = activeProfile();
    if (action === "add-course") courseForm();
    if (action === "edit-course") {
      const course = profile.courses.find((item) => item.id === activeCourseId);
      if (course) courseForm(course);
    }
    if (action === "delete-course") {
      if (window.confirm("Delete this course and its checklist? Saved PDF files for this course will also be removed.")) {
        const course = profile.courses.find((item) => item.id === activeCourseId);
        if (course) {
          Promise.all(course.materials.map((material) => deleteMaterial(material.id))).catch((error) => { console.error("Could not remove course PDFs.", error); showToast("Some PDF files could not be removed.", true); });
          profile.courses = profile.courses.filter((item) => item.id !== course.id);
          saveState(); setView("courses");
        }
      }
    }
    if (action === "add-topic") openModal("Add a syllabus topic", "Break the course into small, trackable steps.", `<form><div class="field"><label for="topic-name">Topic or module</label><input id="topic-name" name="name" maxlength="120" required placeholder="e.g. Binary search trees"></div><div class="modal-footer"><button type="button" class="secondary-btn" data-close-modal>Cancel</button><button class="primary-btn" type="submit">Add topic</button></div></form>`, (data) => {
      const name = String(data.get("name")).trim();
      const course = profile.courses.find((item) => item.id === activeCourseId);
      if (!name || !course) return;
      course.topics.push({ id: uid(), name, done: false }); saveState(); closeModal(); render();
    });
    if (action === "upload-pdf") $("#pdf-input")?.click();
    if (action === "edit-motivation") openModal("A note to your future self", "Write a reminder or a little encouragement to come back to.", `<form><div class="field"><label for="motivation-text">Your personal motivation</label><textarea id="motivation-text" name="motivation" maxlength="320" placeholder="What keeps you moving forward?">${escapeHtml(profile.motivation)}</textarea><span class="field-help">Up to 320 characters. Saved just for this workspace.</span></div><div class="modal-footer"><button type="button" class="secondary-btn" data-close-modal>Cancel</button><button class="primary-btn" type="submit">Save note</button></div></form>`, (data) => { profile.motivation = String(data.get("motivation")).trim(); saveState(); closeModal(); render(); });
    if (action === "add-note") { profile.notes.unshift({ id: uid(), text: "", color: NOTE_COLORS[0] }); saveState(); render(); const field = $("[data-note-text]"); if (field) field.focus(); }
    if (action === "edit-profile") profileForm(profile);
    if (action === "new-profile") { closeModal(); profileForm(); }
    if (action === "switch-profile") openProfiles();
    if (action === "export-data") exportData().catch((error) => { console.error("Could not export backup.", error); showToast("Couldn't export your backup. Check that PDF storage is available.", true); });
    if (action === "import-data") $("#import-input")?.click();
  }

  document.addEventListener("click", (event) => {
    const target = event.target.closest("button,[data-view],.course-card");
    if (!target) return;
    if (target.hasAttribute("data-close-modal")) { closeModal(); return; }
    if (target.dataset.view) { setView(target.dataset.view); return; }
    if (target.classList.contains("course-card")) { activeCourseId = target.dataset.course; setView("course-detail"); return; }
    if (target.dataset.action) { handleAction(target.dataset.action); return; }
    if (target.dataset.selectProfile) { state.activeProfileId = target.dataset.selectProfile; saveState(); closeModal(); setView("dashboard"); return; }
    if (target.dataset.deleteTopic) {
      const course = activeProfile().courses.find((item) => item.id === activeCourseId);
      if (course) { course.topics = course.topics.filter((topic) => topic.id !== target.dataset.deleteTopic); saveState(); render(); }
      return;
    }
    if (target.dataset.deleteNote) {
      activeProfile().notes = activeProfile().notes.filter((note) => note.id !== target.dataset.deleteNote); saveState(); render(); return;
    }
    if (target.dataset.noteColor) {
      const note = activeProfile().notes.find((item) => item.id === target.dataset.noteId);
      if (note) { note.color = target.dataset.noteColor; saveState(); target.closest(".note-card").className = `note-card ${note.color}`; }
      return;
    }
    if (target.dataset.viewPdf) {
      const course = activeProfile().courses.find((item) => item.id === activeCourseId);
      const material = course?.materials.find((item) => item.id === target.dataset.viewPdf);
      if (course && material) openPdf(course, material);
      return;
    }
    if (target.dataset.renamePdf) {
      const course = activeProfile().courses.find((item) => item.id === activeCourseId);
      const material = course?.materials.find((item) => item.id === target.dataset.renamePdf);
      if (!material) return;
      openModal("Rename PDF", "Give this study material a name you'll recognize.", `<form><div class="field"><label for="pdf-name">Material name</label><input id="pdf-name" name="name" maxlength="120" required value="${escapeHtml(material.name)}"></div><div class="modal-footer"><button type="button" class="secondary-btn" data-close-modal>Cancel</button><button class="primary-btn" type="submit">Save name</button></div></form>`, (data) => {
        const name = String(data.get("name")).trim();
        if (name) { material.name = name; saveState(); closeModal(); render(); }
      });
      return;
    }
    if (target.dataset.deletePdf) {
      const course = activeProfile().courses.find((item) => item.id === activeCourseId);
      const material = course?.materials.find((item) => item.id === target.dataset.deletePdf);
      if (course && material && window.confirm(`Delete "${material.name}"?`)) {
        deleteMaterial(material.id).then(() => { course.materials = course.materials.filter((item) => item.id !== material.id); saveState(); render(); showToast("PDF deleted."); }).catch((error) => { console.error("Could not delete PDF.", error); showToast("Couldn't delete this PDF.", true); });
      }
    }
  });

  document.addEventListener("change", (event) => {
    const target = event.target;
    if (target.matches("[data-topic-toggle]")) {
      const course = activeProfile().courses.find((item) => item.id === activeCourseId);
      const topic = course?.topics.find((item) => item.id === target.dataset.topicToggle);
      if (topic) { topic.done = target.checked; saveState(); render(); }
    }
    if (target.id === "pdf-input" && target.files?.length) {
      const file = target.files[0];
      const course = activeProfile().courses.find((item) => item.id === activeCourseId);
      target.value = "";
      if (!course) return;
      if (file.type !== "application/pdf" && !file.name.toLowerCase().endsWith(".pdf")) { showToast("Choose a PDF file to upload.", true); return; }
      const id = uid();
      putMaterial(id, file).then(() => {
        course.materials.push({ id, name: file.name.replace(/\.pdf$/i, ""), size: file.size });
        saveState(); render(); showToast("PDF added to your material vault.");
      }).catch((error) => { console.error("Could not save PDF.", error); showToast("Couldn't store this PDF. Check your browser's available storage.", true); });
    }
    if (target.id === "import-input" && target.files?.length) {
      const file = target.files[0]; target.value = "";
      if (!window.confirm("Importing will replace all Studyflow profiles currently in this browser. Continue?")) return;
      importData(file).catch((error) => { console.error("Could not import backup.", error); showToast(error.message || "Couldn't import this backup.", true); });
    }
  });

  document.addEventListener("input", (event) => {
    const target = event.target;
    if (target.matches("[data-note-text]")) {
      const note = activeProfile().notes.find((item) => item.id === target.dataset.noteText);
      if (note) { note.text = target.value; saveState(); }
    }
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && $("#modal-backdrop").classList.contains("open")) closeModal();
    if ((event.key === "Enter" || event.key === " ") && event.target.matches(".course-card")) { event.preventDefault(); activeCourseId = event.target.dataset.course; setView("course-detail"); }
  });

  $("#modal-backdrop").addEventListener("click", (event) => { if (event.target === $("#modal-backdrop")) closeModal(); });
  $("#profile-switcher").addEventListener("click", openProfiles);
  $("#top-avatar").addEventListener("click", () => profileForm(activeProfile()));
  $("#theme-toggle").addEventListener("click", () => { state.dark = !state.dark; saveState(); });
  $("#top-theme").addEventListener("click", () => { state.dark = !state.dark; saveState(); });
  $("#mobile-menu").addEventListener("click", () => { $("#sidebar").classList.add("mobile-open"); $("#sidebar-scrim").classList.add("open"); });
  $("#sidebar-scrim").addEventListener("click", () => { $("#sidebar").classList.remove("mobile-open"); $("#sidebar-scrim").classList.remove("open"); });

  updateShell();
  render();
})();
