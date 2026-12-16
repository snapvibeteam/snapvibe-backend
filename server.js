 const http = require("http");
const crypto = require("crypto");

const otpStore = new Map();

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization"
  });
  res.end(JSON.stringify(payload));
}

function parseBody(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk.toString();
      if (body.length > 1e6) {
        reject(new Error("Payload too large"));
        req.destroy();
      }
    });
    req.on("end", () => {
      if (!body.trim()) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(body));
      } catch (err) {
        reject(new Error("Invalid JSON body"));
      }
    });
    req.on("error", reject);
  });
}

const server = http.createServer(async (req, res) => {
  const urlPath = (req.url || "/").split("?")[0];

  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization"
    });
    res.end();
    return;
  }

  if (req.method === "GET" && urlPath === "/") {
    res.writeHead(200, {
      "Content-Type": "text/plain; charset=utf-8",
      "Access-Control-Allow-Origin": "*"
    });
    res.end("SnapVibe OTP Server Running");
    return;
  }

  if (req.method === "GET" && urlPath === "/test-otp") {
    sendJson(res, 200, {
      status: "ok",
      resendConfigured: Boolean(process.env.RESEND_API_KEY)
    });
    return;
  }

  if (req.method === "POST" && urlPath === "/send-otp") {
    let body;
    try {
      body = await parseBody(req);
    } catch (err) {
      sendJson(res, 400, { success: false, message: err.message });
      return;
    }

    const email = String(body.email || "").trim().toLowerCase();
    if (!email) {
      sendJson(res, 400, { success: false, message: "Email is required" });
      return;
    }

    if (!process.env.RESEND_API_KEY) {
      sendJson(res, 500, { success: false, message: "RESEND_API_KEY is missing on server" });
      return;
    }

    const otp = crypto.randomInt(100000, 999999).toString();
    const expiresAt = Date.now() + 5 * 60 * 1000;
    otpStore.set(email, { otp, expiresAt });

    try {
      const response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          "Authorization": Bearer ${process.env.RESEND_API_KEY},
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          from: "SnapVibe <onboarding@resend.dev>",
          to: [email],
          subject: "SnapVibe - Your 6-Digit OTP",
          text: Your SnapVibe OTP is: ${otp} (Valid for 5 minutes)
        })
      });

      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        otpStore.delete(email);
        sendJson(res, 500, {
          success: false,
          message: data.message || "Failed to send OTP via Resend"
        });
        return;
      }

      sendJson(res, 200, { success: true, message: "OTP sent" });
    } catch (error) {
      otpStore.delete(email);
      sendJson(res, 500, { success: false, message: error.message });
    }
    return;
  }

  if (req.method === "POST" && urlPath === "/verify-otp") {
    let body;
    try {
      body = await parseBody(req);
    } catch (err) {
      sendJson(res, 400, { success: false, message: err.message });
      return;
    }

    const email = String(body.email || "").trim().toLowerCase();
    const otp = String(body.otp || "").trim();

    const record = otpStore.get(email);
 if (!record) {
      sendJson(res, 400, { success: false, message: "No OTP found. Please resend." });
      return;
    }
    if (Date.now() > record.expiresAt) {
      otpStore.delete(email);
      sendJson(res, 400, { success: false, message: "OTP expired. Please resend." });
      return;
    }
    if (record.otp !== otp) {
      sendJson(res, 400, { success: false, message: "Invalid OTP" });
      return;
    }

    otpStore.delete(email);
    sendJson(res, 200, { success: true, message: "OTP verified" });
    return;
  }

  sendJson(res, 404, { success: false, message: "Route not found" });
});

const PORT = process.env.PORT || 10000;
server.listen(PORT, () => {
  console.log("Server running on port " + PORT);
});
