let accessCode = "";

const loginView = document.getElementById("loginView");
const appView = document.getElementById("appView");
const loginForm = document.getElementById("loginForm");
const loginError = document.getElementById("loginError");
const codeInput = document.getElementById("codeInput");
const logoutBtn = document.getElementById("logoutBtn");
const searchInput = document.getElementById("searchInput");
const serverFilter = document.getElementById("serverFilter");
const searchResults = document.getElementById("searchResults");

function authHeaders(extra = {}) {
  return { "x-access-code": accessCode, ...extra };
}

function formatMerit(val) {
  return val === null || val === undefined ? "-" : Number(val).toLocaleString("en-US");
}

function createMemberRow(member, buttonText, buttonClass, onClick, disabled = false) {
  const row = document.createElement("div");
  row.className = "member-row";

  const info = document.createElement("div");
  const nameEl = document.createElement("div");
  nameEl.className = "member-name";
  nameEl.textContent = member.name;

  const metaEl = document.createElement("div");
  metaEl.className = "member-meta";
  metaEl.textContent = `เซิร์ฟเวอร์: ${member.current_server || "-"} | แต้มคะแนน: ${formatMerit(member.merit_points)}`;

  info.append(nameEl, metaEl);

  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = `btn ${buttonClass}`.trim();
  btn.textContent = buttonText;
  btn.disabled = disabled;
  btn.addEventListener("click", onClick);

  row.append(info, btn);
  return row;
}

// เข้าสู่ระบบ
loginForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  loginError.textContent = "";
  const code = codeInput.value.trim();

  try {
    const res = await fetch("/api/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code }),
    });

    if (!res.ok) {
      loginError.textContent = "รหัสผ่านไม่ถูกต้อง";
      return;
    }

    accessCode = code;
    loginView.classList.add("hidden");
    appView.classList.remove("hidden");
    await refreshAll();
  } catch {
    loginError.textContent = "เชื่อมต่อเซิร์ฟเวอร์ไม่ได้";
  }
});

// ออกจากระบบ
logoutBtn.addEventListener("click", () => {
  accessCode = "";
  codeInput.value = "";
  searchInput.value = "";
  appView.classList.add("hidden");
  loginView.classList.remove("hidden");
});

// สลับแท็บ
document.querySelectorAll(".tab-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".tab-btn").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    const target = btn.dataset.tab;
    document.getElementById("searchTab").classList.toggle("hidden", target !== "searchTab");
    document.getElementById("summaryTab").classList.toggle("hidden", target !== "summaryTab");
  });
});

searchInput.addEventListener("input", runSearch);
serverFilter.addEventListener("change", runSearch);

async function refreshAll() {
  await Promise.all([loadOverview(), runSearch()]);
}

async function runSearch() {
  const q = searchInput.value.trim();
  const server = serverFilter.value;

  if (!q && !server) {
    searchResults.innerHTML = `<div class="empty-state">พิมพ์ชื่อ เซิร์ฟเวอร์ หรือแต้มคะแนนเพื่อค้นหา</div>`;
    return;
  }

  const params = new URLSearchParams({ q, server });
  const res = await fetch(`/api/search?${params.toString()}`, { headers: authHeaders() });
  if (!res.ok) return;

  const list = await res.json();
  searchResults.innerHTML = "";

  if (list.length === 0) {
    searchResults.innerHTML = `<div class="empty-state">ไม่พบข้อมูลที่ตรงกัน</div>`;
    return;
  }

  for (const m of list) {
    const row = createMemberRow(
      m,
      m.isAdded ? "เข้าแล้ว" : "เพิ่ม",
      m.isAdded ? "" : "btn-primary",
      () => addMember(m._key),
      Boolean(m.isAdded)
    );
    searchResults.appendChild(row);
  }
}

async function addMember(key) {
  const res = await fetch("/api/add", {
    method: "POST",
    headers: authHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify({ _key: key }),
  });

  if (res.ok) {
    await refreshAll();
  } else {
    const data = await res.json().catch(() => ({}));
    alert(data.error || "เพิ่มไม่สำเร็จ");
  }
}

async function removeMember(key) {
  const res = await fetch(`/api/added/${encodeURIComponent(key)}`, {
    method: "DELETE",
    headers: authHeaders(),
  });

  if (res.ok) {
    await refreshAll();
  } else {
    const data = await res.json().catch(() => ({}));
    alert(data.error || "ลบไม่สำเร็จ");
  }
}

async function loadOverview() {
  const res = await fetch("/api/overview", { headers: authHeaders() });
  if (!res.ok) return;

  const data = await res.json();

  // อัปเดต dropdown เซิร์ฟเวอร์
  const currentServer = serverFilter.value;
  serverFilter.innerHTML = `<option value="">ทุกเซิร์ฟเวอร์</option>`;
  for (const s of data.servers) {
    const opt = document.createElement("option");
    opt.value = s;
    opt.textContent = s;
    if (s === currentServer) opt.selected = true;
    serverFilter.appendChild(opt);
  }

  // รายชื่อที่เข้าแล้ว
  document.getElementById("addedCount").textContent = data.enteredCount;
  const addedList = document.getElementById("addedList");
  addedList.innerHTML = "";

  if (data.addedMembers.length === 0) {
    addedList.innerHTML = `<div class="empty-state">ยังไม่มีใครถูกเพิ่ม</div>`;
  } else {
    for (const m of data.addedMembers) {
      addedList.appendChild(
        createMemberRow(m, "ลบ", "btn-danger", () => removeMember(m._key))
      );
    }
  }

  // สรุปยอดรวม
  document.getElementById("totalStat").textContent = data.total;
  document.getElementById("enteredStat").textContent = data.enteredCount;
  document.getElementById("remainingStat").textContent = data.remainingCount;
  document.getElementById("remainingBadge").textContent = data.remainingCount;

  // ตารางแยกเซิร์ฟเวอร์
  const tbody = document.getElementById("serverSummaryBody");
  tbody.innerHTML = "";
  for (const s of data.byServer) {
    const tr = document.createElement("tr");
    tr.innerHTML = `
      <td>${s.server}</td>
      <td>${s.total}</td>
      <td>${s.entered}</td>
      <td><strong>${s.remaining}</strong></td>
    `;
    tbody.appendChild(tr);
  }

  // รายชื่อที่ยังไม่เข้า
  const remainingList = document.getElementById("remainingList");
  remainingList.innerHTML = "";
  if (data.remainingMembers.length === 0) {
    remainingList.innerHTML = `<div class="empty-state">สมาชิกเข้าครบทุกคนแล้ว</div>`;
  } else {
    for (const m of data.remainingMembers) {
      remainingList.appendChild(
        createMemberRow(m, "เช็กเข้า", "btn-primary", () => addMember(m._key))
      );
    }
  }
}