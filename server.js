const http = require("http");
const crypto = require("crypto");
const admin = require("firebase-admin");
const { v2: cloudinary } = require("cloudinary");

const PORT = process.env.PORT || 10000;
const OTP_EXPIRY_MS = 5 * 60 * 1000; // 5 minutes
const otpStore = new Map();

// --- Firebase Admin Initialization (safe fallback) ---
let firebaseReady = false;
let firestoreDb = null;
let firebaseInitError = null;

try {
  const projectId = (process.env.FIREBASE_PROJECT_ID || "").trim();
  const clientEmail = (process.env.FIREBASE_CLIENT_EMAIL || "").trim();
  const rawPrivateKey = process.env.FIREBASE_PRIVATE_KEY || "";
  const privateKey = rawPrivateKey
    .replace(/^["']|["']$/g, "")
    .replace(/\\n/g, "\n")
    .trim();

  if (projectId && clientEmail && privateKey) {
    if (!admin.apps.length) {
      admin.initializeApp({
        credential: admin.credential.cert({
          projectId,
          clientEmail,
          privateKey,
        }),
      });
    }
    firestoreDb = admin.firestore();
    firebaseReady = true;
  } else {
    firebaseInitError = "Missing FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, or FIREBASE_PRIVATE_KEY";
    console.warn("Firebase Admin skipped:", firebaseInitError);
  }
} catch (err) {
  firebaseInitError = err?.message || "Firebase Admin init failed";
  console.error("Firebase Admin Init Error:", err);
}

// --- Cloudinary Configuration (safe fallback) ---
const cloudinaryCloudName = (process.env.CLOUDINARY_CLOUD_NAME || "").trim();
const cloudinaryApiKey = (process.env.CLOUDINARY_API_KEY || "").trim();
const cloudinaryApiSecret = (process.env.CLOUDINARY_API_SECRET || "").trim();
const cloudinaryReady = Boolean(
  cloudinaryCloudName && cloudinaryApiKey && cloudinaryApiSecret
);

if (cloudinaryReady) {
  cloudinary.config({
    cloud_name: cloudinaryCloudName,
    api_key: cloudinaryApiKey,
    api_secret: cloudinaryApiSecret,
    secure: true,
  });
} else {
  console.warn("Cloudinary skipped: missing CLOUDINARY_* env variables");
}

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
  });
  res.end(JSON.stringify(payload));
}

function parseJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
      if (raw.length > 1e6) {
        reject(new Error("Request payload too large"));
      }
    });
    req.on("end", () => {
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch (err) {
        reject(new Error("Invalid JSON body received by server"));
      }
    });
    req.on("error", (err) => reject(err));
  });
}

function generateOtp() {
  return String(crypto.randomInt(100000, 1000000));
}

function normalizeEmail(email = "") {
  return String(email || "").trim().toLowerCase();
}

function getEmailDocId(email) {
  return crypto.createHash("sha256").update(normalizeEmail(email)).digest("hex");
}

async function verifyFirebaseAuth(req) {
  if (!firebaseReady) {
    return { ok: false, status: 503, message: `Firebase not ready: ${firebaseInitError}` };
  }
  const authHeader = String(req.headers.authorization || "");
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) {
    return { ok: false, status: 401, message: "Missing Bearer token" };
  }
  try {
    const decoded = await admin.auth().verifyIdToken(match[1].trim());
    return { ok: true, uid: decoded.uid, decoded };
  } catch (err) {
    return { ok: false, status: 401, message: "Invalid or expired Firebase ID token" };
  }
}

const server = http.createServer(async (req, res) => {
  if (req.method === "OPTIONS") {
    return sendJson(res, 200, { success: true });
  }

  const parsedUrl = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
  const url = parsedUrl.pathname;

  // Health & Config Check Endpoint
  if (req.method === "GET" && (url === "/" || url === "/test-otp")) {
    const apiKey = (process.env.BREVO_API_KEY || "").trim();
    const senderEmail = (process.env.GMAIL_USER || "snapvibeteam@gmail.com").trim();

    return sendJson(res, 200, {
      success: true,
      status: "SnapVibe OTP Backend is Live",
      brevoConfigured: Boolean(apiKey),
      firebaseConfigured: firebaseReady,
      cloudinaryConfigured: cloudinaryReady,
      senderEmail,
      activeOtps: otpStore.size,
    });
  }

  // Send OTP Endpoint (with one-time Gmail signup lock)
  if (req.method === "POST" && url === "/send-otp") {
    try {
      const body = await parseJsonBody(req);
      const email = normalizeEmail(body.email);

      if (!email || !email.includes("@")) {
        return sendJson(res, 400, {
          success: false,
          message: "Valid email address is required",
        });
      }

      // Check if this Gmail has already been used for signup
      if (firebaseReady && firestoreDb) {
        const registryRef = firestoreDb.collection("users_registry").doc(getEmailDocId(email));
        const existingSnap = await registryRef.get();
        if (existingSnap.exists) {
          return sendJson(res, 409, {
            success: false,
            code: "GMAIL_ALREADY_USED",
            message: "Your Gmail is already used.",
          });
        }
      }

      const apiKey = (process.env.BREVO_API_KEY || "").trim();
      const senderEmail = (process.env.GMAIL_USER || "snapvibeteam@gmail.com").trim();

      if (!apiKey) {
        console.error("502 Reason: BREVO_API_KEY is missing in Render Environment");
        return sendJson(res, 502, {
          success: false,
          message: "502 Reason: BREVO_API_KEY is missing in Render Environment variables",
        });
      }

      const otp = generateOtp();
      otpStore.set(email, {
        otp,
        expiresAt: Date.now() + OTP_EXPIRY_MS,
      });

      const brevoPayload = {
        sender: {
          name: "SnapVibe",
          email: senderEmail,
        },
        to: [
          {
            email,
          },
        ],
        subject: "Your SnapVibe Verification OTP",
        htmlContent: `
          <div style="font-family: Arial, sans-serif; padding: 20px; color: #111;">
            <h2>SnapVibe Verification Code</h2>
            <p>Your one-time password (OTP) for SnapVibe sign-up is:</p>
            <div style="font-size: 28px; font-weight: bold; letter-spacing: 4px; margin: 16px 0; color: #2563eb;">
              ${otp}
            </div>
            <p>This OTP is valid for 5 minutes. Do not share it with anyone.</p>
          </div>
        `,
        textContent: `Your SnapVibe OTP is ${otp}. It is valid for 5 minutes.`,
      };

      const response = await fetch("https://api.brevo.com/v3/smtp/email", {
        method: "POST",
        headers: {
          accept: "application/json",
          "api-key": apiKey,
          "content-type": "application/json",
        },
        body: JSON.stringify(brevoPayload),
      });

      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        console.error("Brevo API Error:", {
          status: response.status,
          data,
          senderUsed: senderEmail,
          hasApiKey: Boolean(apiKey),
        });

        const reason =
          data?.message ||
          data?.error ||
          `Brevo rejected request with status ${response.status}`;

        return sendJson(res, 502, {
          success: false,
          message: `502 Reason: ${reason} (Status: ${response.status})`,
          brevoStatus: response.status,
          brevoCode: data?.code || null,
          brevoError: data,
        });
      }

      return sendJson(res, 200, {
        success: true,
        message: "OTP sent successfully",
      });
    } catch (err) {
      console.error("Send OTP Catch Error:", err);
      return sendJson(res, 502, {
        success: false,
        message: `502 Reason: ${err?.message || "Unexpected server or network error"}`,
        errorName: err?.name || "Error",
      });
    }
  }

  // Verify OTP Endpoint (with transaction lock to prevent duplicate signup)
  if (req.method === "POST" && url === "/verify-otp") {
    try {
      const body = await parseJsonBody(req);
      const email = normalizeEmail(body.email);
      const otp = String(body.otp || "").trim();

      if (!email || !otp) {
        return sendJson(res, 400, {
          success: false,
          message: "Email and OTP are required",
        });
      }

      const record = otpStore.get(email);
      if (!record) {
        return sendJson(res, 400, {
          success: false,
          message: "No OTP found for this email. Please request a new OTP.",
        });
      }

      if (Date.now() > record.expiresAt) {
        otpStore.delete(email);
        return sendJson(res, 400, {
          success: false,
          message: "OTP has expired. Please request a new OTP.",
        });
      }

      if (record.otp !== otp) {
        return sendJson(res, 400, {
          success: false,
          message: "Invalid OTP. Please check and try again.",
        });
      }

      // Lock Gmail in Firestore registry so it cannot sign up again
      if (firebaseReady && firestoreDb) {
        const registryRef = firestoreDb.collection("users_registry").doc(getEmailDocId(email));
        await firestoreDb.runTransaction(async (tx) => {
          const snap = await tx.get(registryRef);
          if (snap.exists) {
            const err = new Error("Your Gmail is already used.");
            err.statusCode = 409;
            throw err;
          }
          tx.set(registryRef, {
            email,
            locked: true,
            usedAt: admin.firestore.FieldValue.serverTimestamp(),
          });
        });
      }

      otpStore.delete(email);
      return sendJson(res, 200, {
        success: true,
        message: "OTP verified successfully",
      });
    } catch (err) {
      if (err && err.statusCode === 409) {
        return sendJson(res, 409, {
          success: false,
          code: "GMAIL_ALREADY_USED",
          message: "Your Gmail is already used.",
        });
      }
      console.error("Verify OTP Catch Error:", err);
      return sendJson(res, 502, {
        success: false,
        message: `502 Reason: ${err?.message || "Unexpected verification server error"}`,
      });
    }
  }

  // Update Post Visibility Endpoint
  if (req.method === "POST" && url === "/posts/visibility") {
    try {
      const auth = await verifyFirebaseAuth(req);
      if (!auth.ok) {
        return sendJson(res, auth.status, { success: false, message: auth.message });
      }

      const body = await parseJsonBody(req);
      const docId = String(body.docId || "").trim();
      const visibility = String(body.visibility || "").trim().toLowerCase();

      if (!docId || !["public", "private"].includes(visibility)) {
        return sendJson(res, 400, {
          success: false,
          message: "docId and visibility ('public' | 'private') are required",
        });
      }

      const docRef = firestoreDb.collection("posts").doc(docId);
      const snap = await docRef.get();
      if (!snap.exists) {
        return sendJson(res, 404, { success: false, message: "Post not found" });
      }

      const post = snap.data() || {};
      const ownerId = post.ownerId || post.userId || post.uid;
      if (ownerId && ownerId !== auth.uid) {
        return sendJson(res, 403, { success: false, message: "Forbidden: not post owner" });
      }

      await docRef.set(
        {
          visibility,
          updatedAt: admin.firestore.FieldValue.serverTimestamp(),
        },
        { merge: true }
      );

      return sendJson(res, 200, {
        success: true,
        docId,
        visibility,
      });
    } catch (err) {
      console.error("POST /posts/visibility Error:", err);
      return sendJson(res, 500, {
        success: false,
        message: err?.message || "Failed to update post visibility",
      });
    }
  }

  // Get Signed / Authorized Media URL Endpoint
  const mediaMatch = url.match(/^\/posts\/([^/]+)\/media-url$/);
  if (req.method === "GET" && mediaMatch) {
    try {
      const auth = await verifyFirebaseAuth(req);
      if (!auth.ok) {
        return sendJson(res, auth.status, { success: false, message: auth.message });
      }

      if (!cloudinaryReady) {
        return sendJson(res, 503, {
          success: false,
          message: "Cloudinary is not configured in environment variables",
        });
      }

      const docId = decodeURIComponent(mediaMatch[1]);
      const snap = await firestoreDb.collection("posts").doc(docId).get();
      if (!snap.exists) {
        return sendJson(res, 404, { success: false, message: "Post not found" });
      }

      const post = snap.data() || {};
      const ownerId = post.ownerId || post.userId || post.uid;
      const isPrivate = post.visibility === "private";

      if (isPrivate && ownerId !== auth.uid) {
        return sendJson(res, 403, { success: false, message: "Private post access denied" });
      }

      const publicId = String(post.publicId || post.cloudinaryPublicId || "").trim();
      if (!publicId) {
        return sendJson(res, 400, { success: false, message: "Post has no Cloudinary publicId" });
      }

      const resourceType = post.resourceType === "video" ? "video" : "image";
      const deliveryType = isPrivate ? "authenticated" : "upload";
      const expiresAt = Math.floor(Date.now() / 1000) + 300; // 5 minutes

      const signedUrl = cloudinary.url(publicId, {
        resource_type: resourceType,
        type: deliveryType,
        sign_url: true,
        expires_at: expiresAt,
        secure: true,
      });

      return sendJson(res, 200, {
        success: true,
        docId,
        url: signedUrl,
        expiresAt,
      });
    } catch (err) {
      console.error("GET /posts/:docId/media-url Error:", err);
      return sendJson(res, 500, {
        success: false,
        message: err?.message || "Failed to generate media URL",
      });
    }
  }

  return sendJson(res, 404, {
    success: false,
    message: `Route not found: ${req.method} ${url}`,
  });
});

server.listen(PORT, () => {
  console.log(`SnapVibe backend listening on port ${PORT}`);
});
