// api/dongtube-callback.js
// URL ini didaftarkan sebagai "Webhook URL" di halaman Profil pada dashboard
// Dongtube Payment. Dongtube kirim POST ke sini otomatis begitu invoice QRIS
// LUNAS. Endpoint ini TIDAK dipanggil dari browser, murni server-ke-server.
//
// Dongtube mengirim header X-Signature = sha256=HMAC-SHA256(body mentah, API Key).
// Signature diverifikasi pakai BODY MENTAH (belum di-parse JSON), makanya
// bodyParser bawaan Vercel dimatikan lewat handler.config di bagian bawah
// file ini. Config HARUS ditempel ke fungsi yang sama yang di-export.

const crypto = require("crypto");
const { getDb } = require("../lib/firebaseAdmin");
const { API_KEY, markAccessPaid } = require("../lib/dongtube");

function readRawBody(req) {
  return new Promise((resolve, reject) => {
    let data = "";
    req.on("data", (chunk) => (data += chunk));
    req.on("end", () => resolve(data));
    req.on("error", reject);
  });
}

function isValidSignature(rawBody, signatureHeader) {
  if (!signatureHeader || !API_KEY) return false;
  const expected =
    "sha256=" + crypto.createHmac("sha256", API_KEY).update(rawBody).digest("hex");
  const a = Buffer.from(expected);
  const b = Buffer.from(signatureHeader);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).send("Method not allowed");

  try {
    const rawBody = await readRawBody(req);
    const signature = req.headers["x-signature"];

    if (!isValidSignature(rawBody, signature)) {
      console.warn(
        "[dongtube-callback] Signature TIDAK VALID.",
        signature ? "Header X-Signature ada tapi tidak cocok." : "Header X-Signature tidak ada.",
        API_KEY ? "" : "DONGTUBE_API_KEY kosong/tidak diset."
      );
      console.warn(
        "[dongtube-callback] Kalau API Key sudah benar, cek dashboard Dongtube > Profil, apakah ada 'Webhook Secret' terpisah dari API Key."
      );
      return res.status(401).send("Invalid signature");
    }

    const payload = JSON.parse(rawBody);
    const { invoice_id: invoiceId, status, paid_at: paidAt } = payload;

    if (!invoiceId) {
      return res.status(400).send("Data callback tidak lengkap.");
    }

    const db = getDb();
    const snap = await db
      .collection("paidAccess")
      .where("invoiceId", "==", invoiceId)
      .limit(1)
      .get();

    if (snap.empty) {
      console.warn("[dongtube-callback] Invoice tidak ditemukan di Firestore:", invoiceId);
      return res.status(200).send("OK"); // tetap 200 supaya Dongtube tidak retry terus
    }

    const docRef = snap.docs[0].ref;

    if (status === "paid" || payload.event === "invoice.paid") {
      // Helper yang sama dengan jalur polling cadangan (lib/dongtube.js)
      await markAccessPaid(db, docRef, paidAt);
      console.log("[dongtube-callback] Berhasil menandai paid:", invoiceId);
    }

    return res.status(200).send("OK");
  } catch (err) {
    console.error("[dongtube-callback] Error:", err.message, err.cause || "");
    return res.status(500).send("Server error");
  }
}

// PENTING: config ditempel ke fungsi yang SAMA yang di-export. Jangan
// di-assign ke module.exports terpisah sebelum ini, nanti ketimpa.
handler.config = {
  api: { bodyParser: false }
};

module.exports = handler;
