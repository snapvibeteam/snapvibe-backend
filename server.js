const http = require("http"), crypto = require("crypto"), otpStore = new Map();

const json = (res, code, data) => {

  res.writeHead(code, { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET,POST,OPTIONS", "Access-Control-Allow-Headers": "Content-Type,Authorization" });

  res.end(JSON.stringify(data));

};

const readBody = (req) => new Promise((ok, fail) => {

  let s = "";

  req.on("data", (c) => s += c);

  req.on("end", () => { try { ok(s ? JSON.parse(s) : {}); } catch { fail(new Error("Invalid JSON")); } });

});



http.createServer(async (req, res) => {

  const path = (req.url || "/").split("?")[0];

  if (req.method === "OPTIONS") return json(res, 204, {});

  if (req.method === "GET" && path === "/") return res.end("SnapVibe OTP Server Running");

  if (req.method === "GET" && path === "/test-otp") return json(res, 200, { status: "ok", resendConfigured: Boolean(process.env.RESEND_API_KEY) });



  if (req.method === "POST" && path === "/send-otp") {

    const { email: rawEmail } = await readBody(req).catch(() => ({}));

    const email = String(rawEmail || "").trim().toLowerCase();

    if (!email) return json(res, 400, { success: false, message: "Email is required" });

    if (!process.env.RESEND_API_KEY) return json(res, 500, { success: false, message: "RESEND_API_KEY is missing on server" });



    const otp = crypto.randomInt(100000, 999999).toString();

    otpStore.set(email, { otp, expiresAt: Date.now() + 5 * 60 * 1000 });

    try {

      const r = await fetch("https://api.resend.com/emails", {

        method: "POST",

        headers: { Authorization: "Bearer " + process.env.RESEND_API_KEY, "Content-Type": "application/json" },

        body: JSON.stringify({ from: "SnapVibe <onboarding@resend.dev>", to: [email], subject: "SnapVibe - Your 6-Digit OTP", text: "Your SnapVibe OTP is: " + otp + " (Valid for 5 minutes)" })

      });

      const d = await r.json().catch(() => ({}));

      if (!r.ok) { otpStore.delete(email); return json(res, 500, { success: false, message: d.message || "Failed to send OTP via Resend" }); }

      return json(res, 200, { success: true, message: "OTP sent" });

    } catch (e) { otpStore.delete(email); return json(res, 500, { success: false, message: e.message }); }

  }



  if (req.method === "POST" && path === "/verify-otp") {

    const { email: rawEmail, otp: rawOtp } = await readBody(req).catch(() => ({}));

    const email = String(rawEmail || "").trim().toLowerCase(), otp = String(rawOtp || "").trim();

    const rec = otpStore.get(email);

    if (!rec) return json(res, 400, { success: false, message: "No OTP found. Please resend." });

    if (Date.now() > rec.expiresAt) { otpStore.delete(email); return json(res, 400, { success: false, message: "OTP expired. Please resend." }); }

    if (rec.otp !== otp) return json(res, 400, { success: false, message: "Invalid OTP" });

    otpStore.delete(email);

    return json(res, 200, { success: true, message: "OTP verified" });

  }

  json(res, 404, { success: false, message: "Route not found" });

}).listen(process.env.PORT || 10000, () => console.log("Server running on port " + (process.env.PORT || 10000)));
