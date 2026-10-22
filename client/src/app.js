const menuToggle = document.querySelector("[data-menu-toggle]");
const primaryNav = document.querySelector("[data-primary-nav]");

function setMenuOpen(open) {
  if (!menuToggle || !primaryNav) return;
  menuToggle.setAttribute("aria-expanded", String(open));
  menuToggle.querySelector(".sr-only").textContent = open ? "Close navigation" : "Open navigation";
  primaryNav.classList.toggle("is-open", open);
}

menuToggle?.addEventListener("click", () => {
  const isOpen = menuToggle.getAttribute("aria-expanded") === "true";
  setMenuOpen(!isOpen);
});

primaryNav?.addEventListener("click", (event) => {
  if (event.target.closest("a")) setMenuOpen(false);
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") setMenuOpen(false);
});

const year = document.querySelector("[data-current-year]");
if (year) year.textContent = String(new Date().getFullYear());

/* ---------------------------------------------------------
 * Floating Admin Navigation Bar (Active for logged-in admin)
 * --------------------------------------------------------- */
function renderQuickBar(email = "") {
  if (document.querySelector("#admin-quick-bar")) return;

  const banner = document.createElement("aside");
  banner.id = "admin-quick-bar";
  banner.setAttribute("aria-label", "Administrator quick navigation");
  banner.innerHTML = `
    <div style="position:fixed;bottom:24px;right:24px;z-index:99999;display:flex;align-items:center;flex-wrap:wrap;max-width:calc(100vw - 32px);gap:12px;background:#0369a1;color:#ffffff;padding:10px 18px;border-radius:9999px;box-shadow:0 10px 25px -5px rgba(0,0,0,0.38);font-size:13px;font-family:system-ui,-apple-system,sans-serif;font-weight:600;letter-spacing:0.2px;">
      <span style="display:flex;align-items:center;gap:8px;">
        <span aria-hidden="true" style="font-size:15px;">👑</span>
        <span>Admin Active${email ? ` (${email.split("@")[0]})` : ""}</span>
      </span>
      <a href="${import.meta.env.BASE_URL}admin/dashboard.html" style="color:#ffffff;background:rgba(255,255,255,0.22);padding:6px 14px;border-radius:9999px;text-decoration:none;font-weight:700;display:inline-flex;align-items:center;gap:6px;transition:background 0.2s;">
        Return to Dashboard <span aria-hidden="true">↗</span>
      </a>
    </div>
  `;

  const attach = () => {
    if (document.body && !document.querySelector("#admin-quick-bar")) {
      document.body.appendChild(banner);
    }
  };

  if (document.body) {
    attach();
  } else {
    window.addEventListener("DOMContentLoaded", attach);
  }
}

async function checkAdminSession() {
  // 1. Instant check via localStorage / sessionStorage
  const hasLocalActive = localStorage.getItem("daspar_admin_active") === "true";
  const hasSessionActive = sessionStorage.getItem("daspar_admin_active") === "true";
  const storedEmail = localStorage.getItem("daspar_admin_email") || sessionStorage.getItem("daspar_admin_email") || "";

  if (hasLocalActive || hasSessionActive) {
    renderQuickBar(storedEmail);
  }

  // 2. Verify with live backend session
  try {
    const res = await fetch("/api/admin/session", { credentials: "include" });
    if (res.ok) {
      const data = await res.json().catch(() => ({}));
      if (data.authenticated) {
        localStorage.setItem("daspar_admin_active", "true");
        sessionStorage.setItem("daspar_admin_active", "true");
        if (data.user?.email) {
          localStorage.setItem("daspar_admin_email", data.user.email);
          sessionStorage.setItem("daspar_admin_email", data.user.email);
        }
        renderQuickBar(data.user?.email || "");
      } else {
        localStorage.removeItem("daspar_admin_active");
        localStorage.removeItem("daspar_admin_email");
        sessionStorage.removeItem("daspar_admin_active");
        sessionStorage.removeItem("daspar_admin_email");
        document.querySelector("#admin-quick-bar")?.remove();
      }
    }
  } catch {
    // Offline / static preview fallback: keep cached quick bar if previously authenticated
  }
}

if (!window.location.pathname.includes("/admin/")) {
  checkAdminSession();
}


