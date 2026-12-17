import { initializeApp } from "https://www.gstatic.com/firebasejs/11.6.1/firebase-app.js";
import {
  getAuth,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  updateProfile,
  signOut
} from "https://www.gstatic.com/firebasejs/11.6.1/firebase-auth.js";

const firebaseConfig = {
  apiKey: "AIzaSyCghGinL8HXdkd3cvAzHH41rn_xUW_mdeg",
  authDomain: "studyhelper-35.firebaseapp.com",
  projectId: "studyhelper-35",
  storageBucket: "studyhelper-35.firebasestorage.app",
  messagingSenderId: "365258283657",
  appId: "1:365258283657:web:36ddb28b040c53d99e8458"
};

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);

const GUEST_FLAG_KEY = "study_helper:guest_mode";

const gate = document.getElementById("auth-gate");
const card = document.getElementById("auth-card");
const form = document.getElementById("auth-form");
const nameGroup = document.getElementById("auth-name-group");
const nameInput = document.getElementById("auth-name");
const emailInput = document.getElementById("auth-email");
const passwordGroup = document.getElementById("auth-password-group");
const passwordInput = document.getElementById("auth-password");
const showPassBtn = document.getElementById("auth-show-pass");
const emailHint = document.getElementById("auth-email-hint");
const statusEl = document.getElementById("auth-status");
const submitBtn = document.getElementById("auth-submit-btn");
const submitLabel = document.getElementById("auth-submit-label");
const formTitle = document.getElementById("auth-form-title");
const formSubtitle = document.getElementById("auth-form-subtitle");
const guestBtn = document.getElementById("auth-guest-btn");
const signOutBtn = document.getElementById("auth-signout-btn");
const sessionBadge = document.getElementById("auth-session-badge");
const rotatorEl = document.getElementById("auth-rotator");
const previewLabel = document.getElementById("auth-preview-label");
const previewDesc = document.getElementById("auth-preview-desc");

let mode = "signin"; // "signin" | "signup" | "reset"

const taglines = [
  "built for daily focus.",
  "with smart revision queues.",
  "for every course & deadline.",
  "all in one calm workspace."
];

const pitches = {
  courses: {
    label: "Course & Syllabus Tracker",
    desc: "Organize subjects, units, and exam dates with automatic completion percentages."
  },
  revision: {
    label: "Spaced Revision Queue",
    desc: "Surface topics that need review before exam week so nothing slips through."
  },
  focus: {
    label: "Deep Focus Timer",
    desc: "Run focused study blocks linked to your courses and log daily study streaks."
  },
  notes: {
    label: "Sticky Notes & Quick Capture",
    desc: "Jot down formulas, reminders, and #tagged notes without cluttering your main view."
  }
};

// Dynamic headline rotation
let tagIndex = 0;
setInterval(() => {
  if (!rotatorEl || gate?.classList.contains("is-hidden")) return;
  rotatorEl.classList.add("is-swapping");
  setTimeout(() => {
    tagIndex = (tagIndex + 1) % taglines.length;
    rotatorEl.textContent = taglines[tagIndex];
    rotatorEl.classList.remove("is-swapping");
  }, 240);
}, 2800);

// Interactive feature pills
document.querySelectorAll("[data-auth-pitch]").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll("[data-auth-pitch]").forEach((b) => b.classList.remove("is-active"));
    btn.classList.add("is-active");
    const info = pitches[btn.dataset.authPitch];
    if (info && previewLabel && previewDesc) {
      previewLabel.textContent = info.label;
      previewDesc.textContent = info.desc;
    }
  });
});

// Subtle interactive card tilt on desktop
if (card && window.matchMedia("(pointer: fine)").matches) {
  card.addEventListener("mousemove", (e) => {
    const rect = card.getBoundingClientRect();
    const rx = ((rect.height / 2 - (e.clientY - rect.top)) / rect.height) * 5;
    const ry = (((e.clientX - rect.left) - rect.width / 2) / rect.width) * 6;
    card.style.transform = `perspective(900px) rotateX(${rx.toFixed(2)}deg) rotateY(${ry.toFixed(2)}deg)`;
  });
  card.addEventListener("mouseleave", () => {
    card.style.transform = "";
  });
}

function setMode(nextMode) {
  mode = nextMode;
  document.querySelectorAll(".auth-tab").forEach((tab) => {
    const active = tab.dataset.authMode === mode;
    tab.classList.toggle("is-active", active);
    tab.setAttribute("aria-selected", String(active));
  });

  nameGroup.hidden = mode !== "signup";
  passwordGroup.hidden = mode === "reset";
  passwordInput.required = mode !== "reset";

  setStatus("");

  if (mode === "signin") {
    formTitle.textContent = "Welcome back";
    formSubtitle.textContent = "Sign in with your email and password.";
    submitLabel.textContent = "Log in with Email";
  } else if (mode === "signup") {
    formTitle.textContent = "Create your study account";
    formSubtitle.textContent = "Start a new account with email & password.";
    submitLabel.textContent = "Create Account";
  } else {
    formTitle.textContent = "Reset your password";
    formSubtitle.textContent = "We will send a password reset link to your email.";
    submitLabel.textContent = "Send Reset Link";
  }
}

document.querySelectorAll(".auth-tab").forEach((tab) => {
  tab.addEventListener("click", () => setMode(tab.dataset.authMode));
});

showPassBtn?.addEventListener("click", () => {
  const isPass = passwordInput.type === "password";
  passwordInput.type = isPass ? "text" : "password";
  showPassBtn.textContent = isPass ? "Hide" : "Show";
});

// Live email format feedback
emailInput?.addEventListener("input", () => {
  const val = emailInput.value.trim();
  if (!val) {
    emailHint.textContent = "";
    return;
  }
  const valid = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(val);
  emailHint.textContent = valid ? "✓ Valid email format" : "Enter a valid email address";
  emailHint.style.color = valid ? "#2f6b3a" : "#9c5714";
});

function setStatus(message, type = "") {
  statusEl.textContent = message;
  statusEl.className = "auth-status" + (type ? ` is-${type}` : "");
}

function setLoading(busy) {
  submitBtn.disabled = busy;
  if (busy) {
    submitLabel.textContent = "Please wait...";
  } else if (mode === "signin") {
    submitLabel.textContent = "Log in with Email";
  } else if (mode === "signup") {
    submitLabel.textContent = "Create Account";
  } else {
    submitLabel.textContent = "Send Reset Link";
  }
}

function humanAuthError(code) {
  switch (code) {
    case "auth/invalid-email":
      return "Please enter a valid email address.";
    case "auth/invalid-credential":
    case "auth/wrong-password":
    case "auth/user-not-found":
      return "Email or password is incorrect.";
    case "auth/email-already-in-use":
      return "An account with this email already exists. Try logging in.";
    case "auth/weak-password":
      return "Password must be at least 6 characters.";
    case "auth/too-many-requests":
      return "Too many attempts. Wait a moment and try again.";
    case "auth/network-request-failed":
      return "Network error. Check your internet connection.";
    default:
      return "Authentication failed. Please check your details and try again.";
  }
}

form?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const email = emailInput.value.trim();
  const password = passwordInput.value;
  const displayName = nameInput.value.trim();

  if (!email) {
    setStatus("Please enter your email address.", "error");
    emailInput.focus();
    return;
  }

  setLoading(true);
  setStatus("");

  try {
    if (mode === "signin") {
      if (!password) {
        setStatus("Please enter your password.", "error");
        setLoading(false);
        return;
      }
      await signInWithEmailAndPassword(auth, email, password);
      localStorage.removeItem(GUEST_FLAG_KEY);
      setStatus("Signed in! Opening your workspace...", "success");
    } else if (mode === "signup") {
      if (password.length < 6) {
        setStatus("Password should be at least 6 characters.", "error");
        setLoading(false);
        return;
      }
      const cred = await createUserWithEmailAndPassword(auth, email, password);
      if (displayName) {
        await updateProfile(cred.user, { displayName });
      }
      localStorage.removeItem(GUEST_FLAG_KEY);
      setStatus("Account created! Welcome to Study Helper.", "success");
    } else {
      await sendPasswordResetEmail(auth, email);
      setStatus("Password reset email sent. Check your inbox or spam folder.", "success");
    }
  } catch (err) {
    setStatus(humanAuthError(err.code), "error");
  } finally {
    setLoading(false);
  }
});

guestBtn?.addEventListener("click", () => {
  localStorage.setItem(GUEST_FLAG_KEY, "1");
  unlockGate(null, true);
});

signOutBtn?.addEventListener("click", async () => {
  localStorage.removeItem(GUEST_FLAG_KEY);
  if (auth.currentUser) {
    await signOut(auth);
  } else {
    lockGate();
  }
});

function lockGate() {
  document.body.classList.add("auth-locked");
  gate?.classList.remove("is-hidden");
  if (signOutBtn) signOutBtn.hidden = true;
  if (sessionBadge) sessionBadge.hidden = true;
  window.dispatchEvent(new CustomEvent("studyhelper:auth-changed", { detail: { user: null, guest: false } }));
}

function unlockGate(user, isGuest = false) {
  document.body.classList.remove("auth-locked");
  gate?.classList.add("is-hidden");
  if (signOutBtn) signOutBtn.hidden = false;
  if (sessionBadge) {
    sessionBadge.hidden = false;
    sessionBadge.textContent = user ? user.email : "Guest (Local)";
  }
  window.dispatchEvent(new CustomEvent("studyhelper:auth-changed", { detail: { user, guest: isGuest } }));
}

onAuthStateChanged(auth, (user) => {
  if (user) {
    unlockGate(user, false);
  } else if (localStorage.getItem(GUEST_FLAG_KEY) === "1") {
    unlockGate(null, true);
  } else {
    lockGate();
  }
});
