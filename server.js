import express from "express";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { MongoClient } from "mongodb";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 3000;
const ACCESS_CODE = (process.env.ACCESS_CODE || "123456").trim();
const MONGODB_URI = process.env.MONGODB_URI;

if (!MONGODB_URI) {
  console.error("Missing MONGODB_URI environment variable");
  process.exit(1);
}

app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

// ดึงค่าเซิร์ฟเวอร์จาก current_server เป็นหลัก
function pickServer(item) {
  if (!item || typeof item !== "object") return "ไม่ระบุ";
  const raw =
    item.current_server ??
    item.server ??
    item.serverName ??
    item.kingdom ??
    item.world ??
    item.sv ??
    item["เซิร์ฟเวอร์"] ??
    "ไม่ระบุ";
  const s = String(raw).trim();
  return s || "ไม่ระบุ";
}

// ดึงค่าแต้มจาก merit_points เป็นหลัก
function pickPoints(item) {
  if (!item || typeof item !== "object") return 0;
  const raw =
    item.merit_points ??
    item.points ??
    item.point ??
    item.score ??
    item.power ??
    item.merit ??
    item["แต้ม"] ??
    0;
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : 0;
  const cleaned = String(raw).replace(/,/g, "").trim();
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : 0;
}

// ดึงค่า sender
function pickSender(item) {
  if (!item || typeof item !== "object") return "";
  const raw = item.sender ?? item.team ?? item.guild ?? "";
  return String(raw).trim();
}

// อ่านรายชื่อต้นทางจากไฟล์ JSON
function loadAllMembers() {
  const files = ["history_output.json", "history_output2.json"];
  const map = new Map();

  for (const file of files) {
    const filePath = path.join(__dirname, "data", file);
    if (!fs.existsSync(filePath)) continue;
    try {
      const raw = JSON.parse(fs.readFileSync(filePath, "utf8"));
      const list = Array.isArray(raw) ? raw : [];
      for (const item of list) {
        const name =
          typeof item === "string"
            ? item.trim()
            : String(item?.name || item?.username || item?.player || item?.["ชื่อ"] || "").trim();
        if (!name) continue;
        const key = name.toLowerCase();
        if (!map.has(key)) {
          map.set(key, {
            name,
            server: pickServer(item),
            points: pickPoints(item),
            sender: pickSender(item),
          });
        }
      }
    } catch (err) {
      console.error(`Error reading ${file}:`, err.message);
    }
  }

  return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name, "th"));
}

const allMembers = loadAllMembers();
const allMembersByName = new Map(allMembers.map((m) => [m.name.toLowerCase(), m]));

// Middleware ตรวจสิทธิ์ Admin
function requireAdmin(req, res, next) {
  const code = (req.headers["x-access-code"] || "").trim();
  if (!code || code !== ACCESS_CODE) {
    return res.status(401).json({ error: "ไม่มีสิทธิ์เข้าถึง (ต้องเป็น Admin)" });
  }
  next();
}

let addedCollection;

async function initMongo() {
  const client = new MongoClient(MONGODB_URI);
  await client.connect();
  const db = client.db("member_check_app");
  addedCollection = db.collection("added_members");
  await addedCollection.createIndex({ name: 1 }, { unique: true });
}

// ---------- API ฝั่ง Public (User ทุกคนดูได้) ----------

app.get("/api/public/added", async (req, res) => {
  try {
    const docs = await addedCollection
      .find({}, { projection: { _id: 0, name: 1, server: 1, points: 1, sender: 1, addedAt: 1 } })
      .sort({ name: 1 })
      .toArray();
    res.json({ added: docs });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---------- API ฝั่ง Admin ----------

app.post("/api/login", (req, res) => {
  const code = (req.body?.code || "").trim();
  if (code === ACCESS_CODE) {
    return res.json({ ok: true });
  }
  res.status(401).json({ error: "รหัสผ่านไม่ถูกต้อง" });
});

app.get("/api/admin/members", requireAdmin, async (req, res) => {
  try {
    const addedDocs = await addedCollection
      .find({}, { projection: { _id: 0, name: 1, server: 1, points: 1, sender: 1, addedAt: 1 } })
      .sort({ name: 1 })
      .toArray();

    const added = addedDocs.map((doc) => {
      const origin = allMembersByName.get((doc.name || "").toLowerCase());
      const server =
        doc.server && doc.server !== "ไม่ระบุ"
          ? doc.server
          : origin?.server || doc.server || "ไม่ระบุ";
      const points =
        typeof doc.points === "number" && doc.points > 0
          ? doc.points
          : origin?.points ?? (Number(doc.points) || 0);
      const sender = doc.sender || origin?.sender || "";
      return {
        name: doc.name,
        server,
        points,
        sender,
        addedAt: doc.addedAt || null,
      };
    });

    const addedSet = new Set(added.map((m) => m.name.toLowerCase()));
    const unadded = allMembers.filter((m) => !addedSet.has(m.name.toLowerCase()));

    const serverMap = new Map();
    const ensureServer = (sv) => {
      if (!serverMap.has(sv)) {
        serverMap.set(sv, {
          server: sv,
          total: 0,
          added: 0,
          remain: 0,
          addedPoints: 0,
          remainPoints: 0,
        });
      }
      return serverMap.get(sv);
    };

    for (const m of added) {
      const s = ensureServer(m.server || "ไม่ระบุ");
      s.total += 1;
      s.added += 1;
      s.addedPoints += Number(m.points) || 0;
    }
    for (const m of unadded) {
      const s = ensureServer(m.server || "ไม่ระบุ");
      s.total += 1;
      s.remain += 1;
      s.remainPoints += Number(m.points) || 0;
    }

    const byServer = Array.from(serverMap.values()).sort((a, b) =>
      a.server.localeCompare(b.server, "th")
    );

    const summary = {
      totalCount: added.length + unadded.length,
      addedCount: added.length,
      remainCount: unadded.length,
      addedPoints: added.reduce((sum, m) => sum + (Number(m.points) || 0), 0),
      remainPoints: unadded.reduce((sum, m) => sum + (Number(m.points) || 0), 0),
      byServer,
    };

    res.json({ allMembers, added, unadded, summary });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/admin/added", requireAdmin, async (req, res) => {
  try {
    const name = (req.body?.name || "").trim();
    if (!name) return res.status(400).json({ error: "กรุณาระบุชื่อ" });

    const origin = allMembersByName.get(name.toLowerCase());
    const server = (req.body?.server || origin?.server || "ไม่ระบุ").trim();
    const rawPoints = req.body?.points ?? origin?.points ?? 0;
    const cleanedPoints = Number(String(rawPoints).replace(/,/g, ""));
    const points = Number.isFinite(cleanedPoints) ? cleanedPoints : 0;
    const sender = (req.body?.sender ?? origin?.sender ?? "").trim();

    await addedCollection.updateOne(
      { name },
      {
        $set: { name, server, points, sender },
        $setOnInsert: { addedAt: new Date().toISOString() },
      },
      { upsert: true }
    );
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.put("/api/admin/added", requireAdmin, async (req, res) => {
  try {
    const oldName = (req.body?.oldName || "").trim();
    const newName = (req.body?.newName || oldName).trim();
    if (!oldName || !newName) {
      return res.status(400).json({ error: "กรุณาระบุชื่อเดิมและชื่อใหม่" });
    }
    const update = { name: newName };
    if (req.body?.server !== undefined) {
      update.server = String(req.body.server).trim() || "ไม่ระบุ";
    }
    if (req.body?.points !== undefined) {
      const p = Number(String(req.body.points).replace(/,/g, ""));
      update.points = Number.isFinite(p) ? p : 0;
    }
    if (req.body?.sender !== undefined) {
      update.sender = String(req.body.sender).trim();
    }

    await addedCollection.updateOne({ name: oldName }, { $set: update });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete("/api/admin/added", requireAdmin, async (req, res) => {
  try {
    const name = (req.body?.name || req.query?.name || "").trim();
    if (!name) return res.status(400).json({ error: "กรุณาระบุชื่อที่จะลบ" });

    await addedCollection.deleteOne({ name });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

initMongo()
  .then(() => {
    app.listen(PORT, () => {
      console.log(`Server running on port ${PORT} | members=${allMembers.length}`);
    });
  })
  .catch((err) => {
    console.error("MongoDB init failed:", err.message);
    process.exit(1);
  });