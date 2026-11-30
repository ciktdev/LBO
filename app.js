// Kada povežeš Node.js backend, postavi na false
const USE_MOCK_API = false;
const API_BASE_URL = "http://localhost:3001/api";

// Test podaci iz XML-a da odmah vidiš kako radi UI[cite: 1]
const MOCK_DATA = [
  {
    id: 459645,
    filijala: 7,
    lbo: "91100736676",
    broj_obrasca: "96604596450",
    drzava_numericki_kod: "191",
    drzava_naziv: "Hrvatska",
    vazi_od: "2026-09-23",
    vazi_do: "2026-12-11"
  },
  {
    id: 463084,
    filijala: 1,
    lbo: "91100965762",
    broj_obrasca: "96604630846",
    drzava_numericki_kod: "276",
    drzava_naziv: "Nemačka",
    vazi_od: "2026-11-23",
    vazi_do: "2026-11-27"
  },
  {
    id: 463044,
    filijala: 6,
    lbo: "91100775997",
    broj_obrasca: "96604630440",
    drzava_numericki_kod: "276",
    drzava_naziv: "Nemačka",
    vazi_od: "2026-11-22",
    vazi_do: "2027-01-13"
  }
];

// Elementi za uvoz
const dropZone = document.getElementById("dropZone");
const xmlFilesInput = document.getElementById("xmlFilesInput");
const selectFilesBtn = document.getElementById("selectFilesBtn");
const selectedFilesInfo = document.getElementById("selectedFilesInfo");
const uploadBtn = document.getElementById("uploadBtn");
const importStatus = document.getElementById("importStatus");

// Elementi za pretragu
const searchForm = document.getElementById("searchForm");
const searchColumn = document.getElementById("searchColumn");
const searchQuery = document.getElementById("searchQuery");
const resultsSection = document.getElementById("resultsSection");
const resultsCount = document.getElementById("resultsCount");
const resultsBody = document.getElementById("resultsBody");

let selectedFiles = [];

// Otvaranje file dialoga
selectFilesBtn.addEventListener("click", () => xmlFilesInput.click());

xmlFilesInput.addEventListener("change", (e) => {
  handleFiles(Array.from(e.target.files));
});

const toggleImportBtn = document.getElementById("toggleImportBtn");
const importPanel = document.getElementById("importPanel");

toggleImportBtn.addEventListener("click", () => {
  const isHidden = importPanel.classList.toggle("hidden");
  toggleImportBtn.setAttribute("aria-expanded", String(!isHidden));
  toggleImportBtn.textContent = isHidden ? "+ Uvoz XML fajlova" : "− Sakrij uvoz XML-a";
});

// Drag & Drop podrška
dropZone.addEventListener("dragover", (e) => {
  e.preventDefault();
  dropZone.classList.add("dragover");
});

dropZone.addEventListener("dragleave", () => {
  dropZone.classList.remove("dragover");
});

dropZone.addEventListener("drop", (e) => {
  e.preventDefault();
  dropZone.classList.remove("dragover");
  const files = Array.from(e.dataTransfer.files).filter((f) =>
    f.name.toLowerCase().endsWith(".xml")
  );
  handleFiles(files);
});

function handleFiles(files) {
  selectedFiles = files;
  if (selectedFiles.length === 0) {
    selectedFilesInfo.textContent = "";
    uploadBtn.disabled = true;
    return;
  }
  const names = selectedFiles.map((f) => f.name).join(", ");
  selectedFilesInfo.textContent = `Izabrano fajlova (${selectedFiles.length}): ${names}`;
  uploadBtn.disabled = false;
}

// Slanje fajlova na backend
uploadBtn.addEventListener("click", async () => {
  if (selectedFiles.length === 0) return;

  uploadBtn.disabled = true;
  showImportStatus("Uvoz u toku...", false);

  try {
    if (USE_MOCK_API) {
      await new Promise((r) => setTimeout(r, 400));
      showImportStatus(
        `Demo režim: uspešno simuliran uvoz za ${selectedFiles.length} fajl(ova).`,
        false
      );
      return;
    }

    const formData = new FormData();
    selectedFiles.forEach((file) => formData.append("files", file));

    const response = await fetch(`${API_BASE_URL}/import`, {
      method: "POST",
      body: formData
    });

    const data = await response.json();
    if (!response.ok) {
      throw new Error(data.message || "Greška prilikom uvoza.");
    }

    showImportStatus(data.message, false);
    selectedFiles = [];
    xmlFilesInput.value = "";
    selectedFilesInfo.textContent = "";
  } catch (err) {
    showImportStatus(err.message, true);
  } finally {
    uploadBtn.disabled = selectedFiles.length === 0;
  }
});

function showImportStatus(message, isError) {
  importStatus.textContent = message;
  importStatus.classList.remove("hidden", "error");
  if (isError) importStatus.classList.add("error");
}

// Provera da li je današnji datum u opsegu [vazi_od, vazi_do]
function isInsuredToday(vaziOd, vaziDo) {
  const today = new Date();
  const yyyy = today.getFullYear();
  const mm = String(today.getMonth() + 1).padStart(2, "0");
  const dd = String(today.getDate()).padStart(2, "0");
  const todayStr = `${yyyy}-${mm}-${dd}`;

  const odStr = String(vaziOd).slice(0, 10);
  const doStr = String(vaziDo).slice(0, 10);

  return todayStr >= odStr && todayStr <= doStr;
}

function formatDateSr(isoDate) {
  const [y, m, d] = String(isoDate).slice(0, 10).split("-");
  return `${d}.${m}.${y}.`;
}

// Pretraga
searchForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const column = searchColumn.value;
  const query = searchQuery.value.trim();
  if (!query) return;

  try {
    let rows = [];

    if (USE_MOCK_API) {
      rows = MOCK_DATA.filter((item) =>
        String(item[column] ?? "")
          .toLowerCase()
          .includes(query.toLowerCase())
      );
    } else {
      const params = new URLSearchParams({ column, query });
      const res = await fetch(`${API_BASE_URL}/search?${params.toString()}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || "Greška pri pretrazi.");
      rows = data.results;
    }

    renderResults(rows);
  } catch (err) {
    alert(err.message);
  }
});

function renderResults(rows) {
  resultsSection.classList.remove("hidden");
  resultsCount.textContent = `${rows.length} ${rows.length === 1 ? "zapis" : "zapisa"}`;
  resultsBody.innerHTML = "";

  if (rows.length === 0) {
    resultsBody.innerHTML = `
      <tr>
        <td colspan="9" style="text-align:center; color:#6b7280; padding:20px;">
          Nema pronađenih zapisa za zadati kriterijum.
        </td>
      </tr>
    `;
    return;
  }

  rows.forEach((row) => {
    // Ako backend već vrati row.je_osiguran (1/0 ili boolean), koristi njega, inače računaj na frontendu
    const insured =
      typeof row.je_osiguran !== "undefined"
        ? Boolean(row.je_osiguran)
        : isInsuredToday(row.vazi_od, row.vazi_do);

    const tr = document.createElement("tr");
    if (insured) tr.classList.add("row-insured");

    tr.innerHTML = `
      <td>
        <span class="badge ${insured ? "badge-yes" : "badge-no"}">
          ${insured ? "DA" : "NE"}
        </span>
      </td>
      <td>${row.id}</td>
      <td>${row.filijala}</td>
      <td><strong>${row.lbo}</strong></td>
      <td>${row.broj_obrasca}</td>
      <td>${row.drzava_numericki_kod}</td>
      <td>${row.drzava_naziv}</td>
      <td>${formatDateSr(row.vazi_od)}</td>
      <td>${formatDateSr(row.vazi_do)}</td>
    `;
    resultsBody.appendChild(tr);
  });
}