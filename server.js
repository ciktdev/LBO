const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const { exec } = require("child_process");
const express = require("express");
const multer = require("multer");
const { XMLParser } = require("fast-xml-parser");
const { DatabaseSync } = require("node:sqlite");

const app = express();
const PORT = 3001;

// Folder gde se nalazi .exe (ili server.js dok razvijaš)
const APP_DIR = process.pkg ? path.dirname(process.execPath) : __dirname;
const DB_PATH = path.join(APP_DIR, "ino_osiguranje.db");

// Automatsko kreiranje baze i tabela pri prvom pokretanju
const db = new DatabaseSync(DB_PATH);
db.exec("PRAGMA journal_mode = WAL;");

// Jednostavan omotač za transakcije (node:sqlite nema db.transaction)
function runInTransaction(fn) {
  db.exec("BEGIN");
  try {
    fn();
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

db.exec(`
  CREATE TABLE IF NOT EXISTS uvezeni_fajlovi (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    naziv_fajla TEXT NOT NULL,
    sha256 TEXT NOT NULL UNIQUE,
    uvezeno_at TEXT DEFAULT (datetime('now', 'localtime'))
  );

  CREATE TABLE IF NOT EXISTS ino_obrasci (
    id INTEGER PRIMARY KEY,
    filijala INTEGER,
    lbo TEXT NOT NULL,
    broj_obrasca TEXT NOT NULL,
    drzava_numericki_kod TEXT,
    drzava_naziv TEXT,
    vazi_od TEXT NOT NULL,
    vazi_do TEXT NOT NULL,
    izvorni_fajl TEXT NOT NULL,
    uvezeno_at TEXT DEFAULT (datetime('now', 'localtime'))
  );

  CREATE INDEX IF NOT EXISTS idx_lbo ON ino_obrasci(lbo);
  CREATE INDEX IF NOT EXISTS idx_broj_obrasca ON ino_obrasci(broj_obrasca);
`);

const upload = multer({ storage: multer.memoryStorage() });
const xmlParser = new XMLParser({
  ignoreAttributes: false,
  parseTagValue: false
});

// Statički fajlovi (index.html, style.css, app.js) se pakuju unutar .exe preko __dirname
app.use(express.static(__dirname));
app.use(express.json());

function toDateOnly(isoStr) {
  if (!isoStr) return null;
  return String(isoStr).trim().slice(0, 10);
}

// POST /api/import
app.post("/api/import", upload.array("files"), (req, res) => {
  if (!req.files || req.files.length === 0) {
    return res.status(400).json({ message: "Nije poslat nijedan XML fajl." });
  }

  const checkFileStmt = db.prepare("SELECT id FROM uvezeni_fajlovi WHERE sha256 = ?");
  const insertFileStmt = db.prepare(
    "INSERT INTO uvezeni_fajlovi (naziv_fajla, sha256) VALUES (?, ?)"
  );
  const upsertRowStmt = db.prepare(`
    INSERT INTO ino_obrasci (
      id, filijala, lbo, broj_obrasca,
      drzava_numericki_kod, drzava_naziv,
      vazi_od, vazi_do, izvorni_fajl
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      filijala = excluded.filijala,
      lbo = excluded.lbo,
      broj_obrasca = excluded.broj_obrasca,
      drzava_numericki_kod = excluded.drzava_numericki_kod,
      drzava_naziv = excluded.drzava_naziv,
      vazi_od = excluded.vazi_od,
      vazi_do = excluded.vazi_do,
      izvorni_fajl = excluded.izvorni_fajl
  `);

  let totalImportedRows = 0;
  const skippedFiles = [];
  const processedFiles = [];

  const importTransaction = (files) => runInTransaction(() => {
    for (const file of files) {
      const sha256 = crypto.createHash("sha256").update(file.buffer).digest("hex");
      if (checkFileStmt.get(sha256)) {
        skippedFiles.push(file.originalname);
        continue;
      }

      const parsed = xmlParser.parse(file.buffer.toString("utf8"));
      let items = parsed?.INO1obrasci?.InoObrasciIzvoz ?? [];
      if (!Array.isArray(items)) items = items ? [items] : [];

      for (const item of items) {
        const id = Number(item.ID);
        const filijala = item.Filijala !== undefined ? Number(item.Filijala) : null;
        const lbo = String(item.LBO ?? "").trim();
        const brojObrasca = String(item.BrojObrasca ?? "").trim();
        const drzavaKod = String(item.DrzavaNumerickiKod ?? "").trim();
        const drzavaNaziv = String(item.DrzavaNaziv ?? "").trim();
        const vaziOd = toDateOnly(item.Vazi_od);
        const vaziDo = toDateOnly(item.Vazi_do);

        if (!id || !lbo || !vaziOd || !vaziDo) continue;

        upsertRowStmt.run(
          id, filijala, lbo, brojObrasca,
          drzavaKod, drzavaNaziv, vaziOd, vaziDo, file.originalname
        );
        totalImportedRows++;
      }

      insertFileStmt.run(file.originalname, sha256);
      processedFiles.push(file.originalname);
    }
  });

  try {
    importTransaction(req.files);
    let message = `Obrađeno redova: ${totalImportedRows}.`;
    if (processedFiles.length) message += ` Uvezeni fajlovi: ${processedFiles.join(", ")}.`;
    if (skippedFiles.length) message += ` Preskočeni duplikati: ${skippedFiles.join(", ")}.`;

    res.json({ message, totalImportedRows, processedFiles, skippedFiles });
  } catch (err) {
    console.error("Greška pri uvozu:", err);
    res.status(500).json({ message: "Greška prilikom uvoza XML fajla." });
  }
});

// GET /api/search
const ALLOWED_COLUMNS = new Set(["lbo", "broj_obrasca", "id", "filijala", "drzava_naziv"]);

app.get("/api/search", (req, res) => {
  const column = String(req.query.column || "lbo");
  const queryVal = String(req.query.query || "").trim();

  if (!ALLOWED_COLUMNS.has(column) || !queryVal) {
    return res.status(400).json({ message: "Neispravan upit za pretragu." });
  }

  try {
    const isLike = column === "drzava_naziv";
    const whereClause = isLike ? `${column} LIKE ?` : `${column} = ?`;
    const param = isLike ? `%${queryVal}%` : queryVal;

    const rows = db.prepare(`
      SELECT
        id, filijala, lbo, broj_obrasca,
        drzava_numericki_kod, drzava_naziv,
        vazi_od, vazi_do, izvorni_fajl,
        CASE WHEN date('now', 'localtime') BETWEEN vazi_od AND vazi_do THEN 1 ELSE 0 END AS je_osiguran
      FROM ino_obrasci
      WHERE ${whereClause}
      ORDER BY vazi_do DESC, vazi_od DESC
    `).all(param);

    res.json({ results: rows });
  } catch (err) {
    console.error("Greška pri pretrazi:", err);
    res.status(500).json({ message: "Greška prilikom pretrage." });
  }
});

app.listen(PORT, () => {
  const url = `http://localhost:${PORT}`;
  console.log(`Aplikacija je pokrenuta na ${url}`);
  console.log(`Baza podataka: ${DB_PATH}`);
  console.log("Ne zatvarajte ovaj prozor dok radite u aplikaciji.");

  // Automatsko otvaranje browsera na Windowsu
  exec(`start "" "${url}"`);
});