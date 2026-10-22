import { PRODUCT_CATEGORIES, PRODUCTS } from "./data/products.js";

const escapeHtml = (value = "") => String(value).replace(/[&<>"']/g, (char) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
})[char]);

const photoUrl = (file = "") => {
  if (!file) return `${import.meta.env.BASE_URL}assets/logo/logo-1.jpeg`;
  if (file.startsWith("http://") || file.startsWith("https://") || file.startsWith("/")) return file;
  return `${import.meta.env.BASE_URL}assets/products/${encodeURIComponent(file)}`;
};

/* ---------------------------------------------------------
 * 1. Admin Sign-in, Setup Wizard & Recovery Handlers
 * --------------------------------------------------------- */
const loginForm = document.querySelector("#admin-login-form");
if (loginForm) {
  const status = document.querySelector("#admin-login-message");
  const setupBanner = document.querySelector("#first-time-setup-banner");

  // Check if first-time setup has been completed
  fetch("/api/admin/setup/status")
    .then((r) => r.json())
    .then((data) => {
      if (data && !data.setupCompleted && setupBanner) {
        setupBanner.hidden = false;
      }
    })
    .catch(() => {});

  loginForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const email = loginForm.elements.email?.value.trim();
    const password = loginForm.elements.password?.value;

    if (!email || !password) {
      if (status) {
        status.textContent = "Please provide both email address and password.";
        status.style.color = "#dc2626";
      }
      return;
    }

    if (status) {
      status.textContent = "Signing in...";
      status.style.color = "var(--color-primary, #0369a1)";
    }

    try {
      const response = await fetch("/api/admin/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ email, password }),
      });

      const result = await response.json().catch(() => ({}));

      if (response.ok && result.authenticated) {
        if (status) status.textContent = "Sign-in successful. Loading dashboard...";
        localStorage.setItem("daspar_admin_active", "true");
        sessionStorage.setItem("daspar_admin_active", "true");
        if (result.user?.email) {
          localStorage.setItem("daspar_admin_email", result.user.email);
          sessionStorage.setItem("daspar_admin_email", result.user.email);
        }
        window.location.href = `${import.meta.env.BASE_URL}admin/dashboard.html`;
      } else {
        if (status) {
          status.textContent = result.message || result.error || "Invalid email or password.";
          status.style.color = "#dc2626";
        }
      }
    } catch {
      if (status) {
        status.textContent = "Cannot connect to backend server. Ensure backend is running on port 5000.";
        status.style.color = "#dc2626";
      }
    }
  });

  // Emergency Recovery Dialog Handlers
  const openRecoverBtn = document.querySelector("#open-recover-btn");
  const closeRecoverBtn = document.querySelector("#close-recover-btn");
  const recoveryDialog = document.querySelector("#recovery-dialog");
  const recoveryForm = document.querySelector("#recovery-form");
  const recoveryStatusMsg = document.querySelector("#recovery-status-msg");

  openRecoverBtn?.addEventListener("click", () => {
    recoveryForm?.reset();
    if (recoveryStatusMsg) recoveryStatusMsg.textContent = "";
    recoveryDialog?.showModal();
  });

  closeRecoverBtn?.addEventListener("click", () => {
    recoveryDialog?.close();
  });

  recoveryDialog?.addEventListener("click", (e) => {
    if (e.target === recoveryDialog) recoveryDialog.close();
  });

  recoveryForm?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const email = recoveryForm.elements.email?.value.trim();
    const recoveryKey = recoveryForm.elements.recoveryKey?.value.trim().toUpperCase();
    const newPassword = recoveryForm.elements.newPassword?.value;
    const confirmPassword = recoveryForm.elements.confirmPassword?.value;

    if (!email || !recoveryKey || !newPassword) {
      if (recoveryStatusMsg) {
        recoveryStatusMsg.textContent = "Please fill in all fields.";
        recoveryStatusMsg.style.color = "#dc2626";
      }
      return;
    }

    if (newPassword.length < 8) {
      if (recoveryStatusMsg) {
        recoveryStatusMsg.textContent = "New password must be at least 8 characters.";
        recoveryStatusMsg.style.color = "#dc2626";
      }
      return;
    }

    if (newPassword !== confirmPassword) {
      if (recoveryStatusMsg) {
        recoveryStatusMsg.textContent = "Passwords do not match.";
        recoveryStatusMsg.style.color = "#dc2626";
      }
      return;
    }

    if (recoveryStatusMsg) {
      recoveryStatusMsg.textContent = "Verifying recovery key and setting password...";
      recoveryStatusMsg.style.color = "#0369a1";
    }

    try {
      const res = await fetch("/api/admin/recover", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, recoveryKey, newPassword }),
      });
      const data = await res.json().catch(() => ({}));

      if (res.ok && data.success) {
        if (recoveryStatusMsg) {
          recoveryStatusMsg.textContent = "Password updated! You can now sign in.";
          recoveryStatusMsg.style.color = "#16a34a";
        }
        setTimeout(() => {
          recoveryDialog?.close();
          if (loginForm.elements.email) loginForm.elements.email.value = email;
          if (loginForm.elements.password) loginForm.elements.password.focus();
        }, 1200);
      } else {
        if (recoveryStatusMsg) {
          recoveryStatusMsg.textContent = data.error || "Password reset failed.";
          recoveryStatusMsg.style.color = "#dc2626";
        }
      }
    } catch {
      if (recoveryStatusMsg) {
        recoveryStatusMsg.textContent = "Network error. Make sure the backend server is running.";
        recoveryStatusMsg.style.color = "#dc2626";
      }
    }
  });
}

// 1B. One-Time Setup Wizard Handler
const setupForm = document.querySelector("#admin-setup-form");
if (setupForm) {
  const status = document.querySelector("#setup-message");
  const formContainer = document.querySelector("#setup-form-container");
  const successCard = document.querySelector("#setup-success-card");
  const displayKey = document.querySelector("#display-recovery-key");
  const copyBtn = document.querySelector("#copy-recovery-key-btn");

  // Check if setup was already completed
  fetch("/api/admin/setup/status")
    .then((r) => r.json())
    .then((data) => {
      if (data && data.setupCompleted) {
        if (status) {
          status.textContent = "Setup has already been completed. Redirecting to login...";
          status.style.color = "#dc2626";
        }
        setTimeout(() => {
          window.location.href = `${import.meta.env.BASE_URL}admin/login.html`;
        }, 1500);
      }
    })
    .catch(() => {});

  setupForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const name = setupForm.elements.name?.value.trim();
    const email = setupForm.elements.email?.value.trim();
    const password = setupForm.elements.password?.value;
    const confirmPassword = setupForm.elements.confirmPassword?.value;

    if (!email || !password) {
      if (status) {
        status.textContent = "Email address and password are required.";
        status.style.color = "#dc2626";
      }
      return;
    }

    if (password.length < 8) {
      if (status) {
        status.textContent = "Password must be at least 8 characters long.";
        status.style.color = "#dc2626";
      }
      return;
    }

    if (password !== confirmPassword) {
      if (status) {
        status.textContent = "Passwords do not match.";
        status.style.color = "#dc2626";
      }
      return;
    }

    if (status) {
      status.textContent = "Completing setup and initializing administrator credentials...";
      status.style.color = "#0369a1";
    }

    try {
      const res = await fetch("/api/admin/setup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ name, email, password }),
      });
      const data = await res.json().catch(() => ({}));

      if (res.ok && data.success) {
        localStorage.setItem("daspar_admin_active", "true");
        sessionStorage.setItem("daspar_admin_active", "true");
        if (data.user?.email) {
          localStorage.setItem("daspar_admin_email", data.user.email);
          sessionStorage.setItem("daspar_admin_email", data.user.email);
        }
        if (displayKey) displayKey.textContent = data.recoveryKey;
        if (formContainer) formContainer.hidden = true;
        if (successCard) successCard.hidden = false;
      } else {
        if (status) {
          status.textContent = data.error || "Setup failed. Please try again.";
          status.style.color = "#dc2626";
        }
      }
    } catch {
      if (status) {
        status.textContent = "Cannot connect to backend server. Make sure port 5000 is running.";
        status.style.color = "#dc2626";
      }
    }
  });

  copyBtn?.addEventListener("click", () => {
    if (displayKey?.textContent) {
      navigator.clipboard.writeText(displayKey.textContent);
      copyBtn.textContent = "Copied!";
      setTimeout(() => { copyBtn.textContent = "Copy"; }, 2000);
    }
  });
}


/* ---------------------------------------------------------
 * 2. Admin Dashboard Handler
 * --------------------------------------------------------- */
const body = document.querySelector("#admin-products-body");
if (body) {
  let liveProducts = [...PRODUCTS];
  let liveCategories = [...PRODUCT_CATEGORIES];
  let targetDeleteId = null;

  const search = document.querySelector("#admin-search");
  const empty = document.querySelector("#admin-empty");
  const statusBanner = document.querySelector("#admin-prototype-banner");
  const userNameEl = document.querySelector("#admin-user-name");
  const userAvatarEl = document.querySelector("#admin-user-avatar");
  const logoutBtn = document.querySelector("#admin-logout-button");
  const form = document.querySelector("#product-entry-form");
  const formStatus = document.querySelector("#admin-form-status");
  const editingIdInput = document.querySelector("#editing-product-id");
  const deleteDialog = document.querySelector("#delete-dialog");
  const confirmDeleteBtn = document.querySelector("#confirm-delete-button");
  const deleteDialogText = document.querySelector("#delete-dialog-text");

  // Populate category select dropdown
  const categorySelect = document.querySelector("#product-category");
  function updateCategoryDropdown(cats) {
    if (!categorySelect) return;
    categorySelect.innerHTML = '<option value="">Choose a category</option>' +
      cats.map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.label)}</option>`).join("");
  }
  updateCategoryDropdown(liveCategories);

  function updateMetrics(products) {
    const uniquePhotos = new Set(products.flatMap((item) => item.images || []));
    const statProducts = document.querySelector("[data-stat-products]");
    const statStock = document.querySelector("[data-stat-stock]");
    const statPhotos = document.querySelector("[data-stat-photos]");
    if (statProducts) statProducts.textContent = String(products.length);
    if (statStock) statStock.textContent = String(products.filter((item) => item.availability === "in_stock").length);
    if (statPhotos) statPhotos.textContent = String(uniquePhotos.size);
  }

  function renderRows() {
    const query = (search?.value || "").trim().toLocaleLowerCase();
    const records = liveProducts.filter((item) =>
      `${item.name} ${item.categoryLabel} ${item.description || ""}`.toLocaleLowerCase().includes(query)
    );

    body.innerHTML = records.map((item) => {
      const hasDetails = Boolean(item.description || (item.specifications && item.specifications.length));
      const firstImage = (item.images && item.images[0]) || "";
      return `
        <tr>
          <td><div class="admin-table-item"><img class="admin-table-thumb" src="${escapeHtml(photoUrl(firstImage))}" alt="" loading="lazy" decoding="async"><span><strong>${escapeHtml(item.name)}</strong><small>${escapeHtml(item.categoryLabel)}</small></span></div></td>
          <td><span class="admin-status ${hasDetails ? "admin-status--details" : "admin-status--pending"}">${hasDetails ? "Details listed" : "Name listed"}</span></td>
          <td><span class="admin-status admin-status--stock">${item.availability === "in_stock" ? "Available" : item.availability === "out_of_stock" ? "Unavailable" : "Status not listed"}</span></td>
          <td><div class="table-actions"><button type="button" class="icon-action" data-edit-product="${escapeHtml(item.id)}" aria-label="Edit ${escapeHtml(item.name)}">Edit</button><button type="button" class="icon-action icon-action--danger" data-delete-product="${escapeHtml(item.id)}" aria-label="Delete ${escapeHtml(item.name)}">Delete</button></div></td>
        </tr>`;
    }).join("");

    if (empty) empty.hidden = records.length > 0;
  }

  // Load live data from the backend
  async function loadDashboardData() {
    try {
      const [prodsRes, catsRes, statsRes] = await Promise.all([
        fetch("/api/admin/products", { credentials: "include" }),
        fetch("/api/public/categories"),
        fetch("/api/admin/stats", { credentials: "include" }),
      ]);

      if (prodsRes.ok) {
        liveProducts = await prodsRes.json();
      }
      if (catsRes.ok) {
        liveCategories = await catsRes.json();
        updateCategoryDropdown(liveCategories);
      }
      if (statsRes.ok) {
        const stats = await statsRes.json();
        const statProducts = document.querySelector("[data-stat-products]");
        const statStock = document.querySelector("[data-stat-stock]");
        const statPhotos = document.querySelector("[data-stat-photos]");
        if (statProducts) statProducts.textContent = String(stats.totalProducts);
        if (statStock) statStock.textContent = String(stats.inStock);
        if (statPhotos) statPhotos.textContent = String(stats.totalPhotos);
      } else {
        updateMetrics(liveProducts);
      }

      renderRows();
    } catch {
      updateMetrics(liveProducts);
      renderRows();
    }
  }

  // Check administrator session on page load
  async function checkSession() {
    try {
      const res = await fetch("/api/admin/session", { credentials: "include" });
      const data = await res.json().catch(() => ({}));

      if (data.authenticated) {
        localStorage.setItem("daspar_admin_active", "true");
        sessionStorage.setItem("daspar_admin_active", "true");
        if (data.user?.email) {
          localStorage.setItem("daspar_admin_email", data.user.email);
          sessionStorage.setItem("daspar_admin_email", data.user.email);
        }
        if (userNameEl) userNameEl.textContent = data.user?.email || "Administrator";
        if (userAvatarEl) userAvatarEl.textContent = (data.user?.email?.[0] || "A").toUpperCase();
        if (statusBanner) {
          statusBanner.className = "admin-prototype-banner";
          statusBanner.style.background = "#0284c7";
          statusBanner.style.color = "#ffffff";
          statusBanner.style.borderColor = "#0369a1";
          statusBanner.innerHTML = `<strong>Connected to Live Backend.</strong> Authenticated as <code>${escapeHtml(data.user?.email)}</code>. Changes persist directly to the database.`;
        }
        await loadDashboardData();
      } else {
        localStorage.removeItem("daspar_admin_active");
        localStorage.removeItem("daspar_admin_email");
        sessionStorage.removeItem("daspar_admin_active");
        sessionStorage.removeItem("daspar_admin_email");
        // Not authenticated; redirect to login
        window.location.href = `${import.meta.env.BASE_URL}admin/login.html`;
      }
    } catch {
      // Backend not running; leave visual preview intact
      renderRows();
      updateMetrics(liveProducts);
    }
  }

  checkSession();

  // Search filter
  search?.addEventListener("input", renderRows);

  // Sign out button
  logoutBtn?.addEventListener("click", async () => {
    try {
      await fetch("/api/admin/session", { method: "DELETE", credentials: "include" });
    } finally {
      localStorage.removeItem("daspar_admin_active");
      localStorage.removeItem("daspar_admin_email");
      sessionStorage.removeItem("daspar_admin_active");
      sessionStorage.removeItem("daspar_admin_email");
      window.location.href = `${import.meta.env.BASE_URL}admin/login.html`;
    }
  });

  // Table edit & delete handlers
  body.addEventListener("click", (event) => {
    const edit = event.target.closest("[data-edit-product]");
    if (edit) {
      const item = liveProducts.find((product) => product.id === edit.dataset.editProduct);
      if (!item) return;

      showView("add");
      document.querySelector("#add-title").textContent = `Edit Product: ${item.name}`;
      if (editingIdInput) editingIdInput.value = item.id;
      document.querySelector("#product-name").value = item.name;
      document.querySelector("#product-category").value = item.categoryId;
      document.querySelector("#product-short").value = item.description || "";
      document.querySelector("#product-description").value = item.description || "";
      document.querySelector("#product-specs").value = (item.specifications || [])
        .map((spec) => `${spec.label}: ${spec.value}`)
        .join("\n");
      document.querySelector("#product-availability").value = item.availability;
      if (formStatus) formStatus.textContent = "";
      return;
    }

    const del = event.target.closest("[data-delete-product]");
    if (del) {
      targetDeleteId = del.dataset.deleteProduct;
      const item = liveProducts.find((p) => p.id === targetDeleteId);
      if (deleteDialogText && item) {
        deleteDialogText.textContent = `Are you sure you want to permanently delete "${item.name}"? This action cannot be undone.`;
      }
      deleteDialog?.showModal();
    }
  });

  // Confirm delete handler
  confirmDeleteBtn?.addEventListener("click", async () => {
    if (!targetDeleteId) return;
    try {
      confirmDeleteBtn.disabled = true;
      confirmDeleteBtn.textContent = "Deleting...";

      const res = await fetch(`/api/admin/products/${encodeURIComponent(targetDeleteId)}`, {
        method: "DELETE",
        credentials: "include",
      });

      if (res.ok) {
        liveProducts = liveProducts.filter((p) => p.id !== targetDeleteId);
        targetDeleteId = null;
        deleteDialog?.close();
        await loadDashboardData();
      } else {
        const err = await res.json().catch(() => ({}));
        alert(err.error || "Failed to delete product.");
      }
    } catch {
      alert("Network error: Could not reach backend server.");
    } finally {
      confirmDeleteBtn.disabled = false;
      confirmDeleteBtn.textContent = "Delete permanently";
    }
  });

  // Form submit handler (Create / Update product + Photo upload)
  form?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const editingId = editingIdInput?.value.trim();
    const productName = form.elements.productName.value.trim();
    const categoryId = form.elements.category.value;
    const description = form.elements.description.value.trim() || form.elements.shortDescription.value.trim();
    const specsRaw = form.elements.specifications.value.trim();
    const availability = form.elements.availability.value;
    const photoFiles = form.elements.photos?.files;

    if (!productName || !categoryId) {
      if (formStatus) {
        formStatus.textContent = "Product name and category are required.";
        formStatus.style.color = "#dc2626";
      }
      form.elements.productName.focus();
      return;
    }

    // Parse specifications textarea (lines with "Label: Value" or just "Feature")
    const specifications = specsRaw
      ? specsRaw
          .split("\n")
          .map((line) => line.trim())
          .filter(Boolean)
          .map((line) => {
            const colonIdx = line.indexOf(":");
            if (colonIdx > 0) {
              return { label: line.slice(0, colonIdx).trim(), value: line.slice(colonIdx + 1).trim() };
            }
            return { label: "Feature", value: line };
          })
      : [];

    if (formStatus) {
      formStatus.textContent = editingId ? "Updating product..." : "Creating product...";
      formStatus.style.color = "var(--color-primary, #0369a1)";
    }

    try {
      let savedProduct = null;

      if (editingId) {
        // Update existing product
        const patchRes = await fetch(`/api/admin/products/${encodeURIComponent(editingId)}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({
            name: productName,
            categoryId,
            description,
            specifications,
            availability,
          }),
        });

        if (!patchRes.ok) {
          const err = await patchRes.json().catch(() => ({}));
          throw new Error(err.error || "Failed to update product.");
        }
        savedProduct = await patchRes.json();
      } else {
        // Create new product
        const postRes = await fetch("/api/admin/products", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({
            name: productName,
            categoryId,
            description,
            specifications,
            availability,
            images: [],
          }),
        });

        if (!postRes.ok) {
          const err = await postRes.json().catch(() => ({}));
          throw new Error(err.error || "Failed to create product.");
        }
        savedProduct = await postRes.json();
      }

      // Handle photo uploads if any were selected
      if (photoFiles && photoFiles.length > 0 && savedProduct?.id) {
        if (formStatus) formStatus.textContent = "Uploading product photos...";
        const formData = new FormData();
        for (let i = 0; i < photoFiles.length; i++) {
          formData.append("photos", photoFiles[i]);
        }

        const uploadRes = await fetch(`/api/admin/products/${encodeURIComponent(savedProduct.id)}/images`, {
          method: "POST",
          credentials: "include",
          body: formData,
        });

        if (!uploadRes.ok) {
          console.warn("Image upload warning:", await uploadRes.json().catch(() => ({})));
        }
      }

      if (formStatus) {
        formStatus.textContent = "Product saved successfully!";
        formStatus.style.color = "#15803d";
      }

      form.reset();
      if (editingIdInput) editingIdInput.value = "";
      document.querySelector("#add-title").textContent = "Add a product";

      await loadDashboardData();
      setTimeout(() => {
        showView("overview");
      }, 700);
    } catch (error) {
      if (formStatus) {
        formStatus.textContent = error.message || "Failed to save product.";
        formStatus.style.color = "#dc2626";
      }
    }
  });

  // 2B. Account Settings Handler
  const dashboardRecoveryKeyEl = document.querySelector("#dashboard-recovery-key");
  const dashboardCopyKeyBtn = document.querySelector("#dashboard-copy-key-btn");
  const accountEmailInput = document.querySelector("#account-email");
  const accountForm = document.querySelector("#admin-account-form");
  const accountFormStatus = document.querySelector("#account-form-status");

  async function loadAccountProfile() {
    try {
      const res = await fetch("/api/admin/account", { credentials: "include" });
      if (res.ok) {
        const profile = await res.json();
        if (dashboardRecoveryKeyEl) {
          dashboardRecoveryKeyEl.textContent = profile.recoveryKey || "No key registered";
        }
        if (accountEmailInput) {
          accountEmailInput.value = profile.email || "";
        }
      }
    } catch {
      // offline
    }
  }

  dashboardCopyKeyBtn?.addEventListener("click", () => {
    if (dashboardRecoveryKeyEl?.textContent) {
      navigator.clipboard.writeText(dashboardRecoveryKeyEl.textContent);
      dashboardCopyKeyBtn.textContent = "Copied!";
      setTimeout(() => { dashboardCopyKeyBtn.textContent = "Copy Key"; }, 2000);
    }
  });

  accountForm?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const newEmail = accountForm.elements.newEmail?.value.trim();
    const currentPassword = accountForm.elements.currentPassword?.value;
    const newPassword = accountForm.elements.newPassword?.value;
    const confirmPassword = accountForm.elements.confirmPassword?.value;

    if (!currentPassword) {
      if (accountFormStatus) {
        accountFormStatus.textContent = "Current password is required to save changes.";
        accountFormStatus.style.color = "#dc2626";
      }
      return;
    }

    if (newPassword) {
      if (newPassword.length < 8) {
        if (accountFormStatus) {
          accountFormStatus.textContent = "New password must be at least 8 characters long.";
          accountFormStatus.style.color = "#dc2626";
        }
        return;
      }
      if (newPassword !== confirmPassword) {
        if (accountFormStatus) {
          accountFormStatus.textContent = "New passwords do not match.";
          accountFormStatus.style.color = "#dc2626";
        }
        return;
      }
    }

    if (accountFormStatus) {
      accountFormStatus.textContent = "Saving account updates...";
      accountFormStatus.style.color = "#0369a1";
    }

    try {
      const res = await fetch("/api/admin/account", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ currentPassword, newEmail, newPassword }),
      });
      const data = await res.json().catch(() => ({}));

      if (res.ok && data.success) {
        if (accountFormStatus) {
          accountFormStatus.textContent = "Account settings updated successfully!";
          accountFormStatus.style.color = "#15803d";
        }
        accountForm.elements.currentPassword.value = "";
        if (accountForm.elements.newPassword) accountForm.elements.newPassword.value = "";
        if (accountForm.elements.confirmPassword) accountForm.elements.confirmPassword.value = "";
        if (userNameEl && data.user?.email) {
          userNameEl.textContent = data.user.email;
        }
        await loadAccountProfile();
      } else {
        if (accountFormStatus) {
          accountFormStatus.textContent = data.error || "Failed to update account.";
          accountFormStatus.style.color = "#dc2626";
        }
      }
    } catch {
      if (accountFormStatus) {
        accountFormStatus.textContent = "Network error. Make sure server is running.";
        accountFormStatus.style.color = "#dc2626";
      }
    }
  });

  // Call profile loader when session is confirmed
  loadAccountProfile();
}

/* ---------------------------------------------------------
 * 3. View Switcher & Modal Handlers
 * --------------------------------------------------------- */
function showView(name, navName = name) {
  document.querySelectorAll("[data-admin-view]").forEach((view) => {
    const active = view.dataset.adminView === name;
    view.hidden = !active;
    view.classList.toggle("is-visible", active);
  });
  document.querySelectorAll("[data-admin-nav]").forEach((link) => link.classList.toggle("is-active", link.dataset.adminNav === navName));
  if (name === "overview" || name === "products") window.location.hash = "overview";
  if (name === "add") window.location.hash = "add-product";
  if (name === "account") {
    window.location.hash = "account";
  }
}


document.querySelectorAll("[data-admin-nav]").forEach((link) => {
  link.addEventListener("click", (event) => {
    event.preventDefault();
    const selectedNav = link.dataset.adminNav;
    const destination = selectedNav === "products" ? "overview" : selectedNav;
    showView(destination, selectedNav);
    if (selectedNav === "products") document.querySelector("#products-view")?.scrollIntoView({ behavior: "smooth", block: "start" });
  });
});

document.querySelectorAll("[data-open-add]").forEach((button) => button.addEventListener("click", () => {
  const form = document.querySelector("#product-entry-form");
  form?.reset();
  const editingIdInput = document.querySelector("#editing-product-id");
  if (editingIdInput) editingIdInput.value = "";
  const title = document.querySelector("#add-title");
  if (title) title.textContent = "Add a product";
  const status = document.querySelector("#admin-form-status");
  if (status) status.textContent = "";
  showView("add");
}));

document.querySelectorAll("[data-back-overview]").forEach((button) => button.addEventListener("click", () => showView("overview")));
document.querySelector("[data-close-delete]")?.addEventListener("click", () => document.querySelector("#delete-dialog")?.close());
document.querySelector("#delete-dialog")?.addEventListener("click", (event) => { if (event.target === event.currentTarget) event.currentTarget.close(); });
