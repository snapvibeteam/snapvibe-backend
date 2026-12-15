require("dotenv").config();
const express = require("express");
const nodemailer = require("nodemailer");
const cors = require("cors");
const crypto = require("crypto");

const app = express();
app.use(express.json());
app.use(cors());

const otpStore = new Map();
const RESEND_COOLDOWN_MS = 45 * 1000;

const transporter = nodemailer.createTransport({
  service: "gmail",
  auth: {
    user: process.env.GMAIL_USER,
    pass: process.env.GMAIL_APP_PASSWORD
  }
});
app.get("/test-otp", (req, res) => {
  res.send(
    <html>
      <body style="font-family: Arial; padding: 40px; background: #111; color: #fff;">
        <h2>SnapVibe Live OTP Test</h2>
        <button onclick="sendOtp()" style="padding: 15px 30px; font-size: 18px; cursor: pointer;">
          Send OTP Now
        </button>
        <pre id="out" style="margin-top: 20px; background: #222; padding: 20px;"></pre>
        <script>
          async function sendOtp() {
            const out = document.getElementById("out");
            out.textContent = "Sending...";
            try {
              const r = await fetch("/send-otp", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ email: "ankitgamerz512@gmail.com" })
              });
              const d = await r.json();
              out.textContent = JSON.stringify(d, null, 2);
            } catch (e) {
              out.textContent = e.message;
            }
          }
        </script>
      </body>
    </html>
  );
});
app.post("/send-otp", async (req, res) => {
  const email = (req.body.email || "").trim().toLowerCase();
  if (!email) {
    return res.status(400).json({ success: false, message: "Email is required" });
  }

  const existing = otpStore.get(email);
  const now = Date.now();
  if (existing && existing.lastSentAt && now - existing.lastSentAt < RESEND_COOLDOWN_MS) {
    const waitSec = Math.ceil((RESEND_COOLDOWN_MS - (now - existing.lastSentAt)) / 1000);
    return res.status(429).json({
      success: false,
      message: "Please wait " + waitSec + "s before requesting another OTP"
    });
  }

  const otp = crypto.randomInt(100000, 999999).toString();
  const expiresAt = Date.now() + 5 * 60 * 1000;
  otpStore.set(email, { otp, expiresAt, lastSentAt: now });

  try {
    await transporter.sendMail({
      from: '"SnapVibe" <' + process.env.GMAIL_USER + ">",
      to: email,
      subject: "SnapVibe - Your 6-Digit Sign-Up OTP",
      html:
        '<div style="font-family: Arial, sans-serif; padding: 20px;">' +
        '<h2 style="margin: 0; color: #111827;">SnapVibe</h2>' +
        '<p style="color: #4b5563;">Use the 6-digit OTP below to complete your sign-up:</p>' +
        '<div style="font-size: 28px; font-weight: bold; letter-spacing: 6px; margin: 16px 0; color: #2563eb;">' +
        otp +
        "</div>" +
        '<p style="font-size: 12px; color: #6b7280;">Valid for 5 minutes.</p>' +
        "</div>"
    });

    return res.json({ success: true, message: "OTP sent to Gmail" });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

app.post("/verify-otp", (req, res) => {
  const email = (req.body.email || "").trim().toLowerCase();
  const otp = (req.body.otp || "").trim();

  const record = otpStore.get(email);
  if (!record) {
    return res.status(400).json({ success: false, message: "No OTP found. Please resend." });
  }
  if (Date.now() > record.expiresAt) {
    otpStore.delete(email);
    return res.status(400).json({ success: false, message: "OTP expired. Please resend." });
  }
  if (record.otp !== otp) {
    return res.status(400).json({ success: false, message: "Invalid 6-digit OTP" });
  }

  otpStore.delete(email);
  return res.json({ success: true, message: "OTP verified successfully" });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log("SnapVibe OTP server running on port " + PORT);
}); 
