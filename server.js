require("dotenv").config();
const express = require("express");
const cors = require("cors");
const crypto = require("crypto");

const app = express();
app.use(express.json());
app.use(cors());

const otpStore = new Map();

app.get("/", (req, res) => {
  res.send("SnapVibe OTP Server Running");
});

app.get("/test-otp", (req, res) => {
  res.json({
    status: "ok",
    resendConfigured: Boolean(process.env.RESEND_API_KEY)
  });
});

app.post("/send-otp", async (req, res) => {
  const email = (req.body.email || "").trim().toLowerCase();
  if (!email) {
    return res.status(400).json({ success: false, message: "Email is required" });
  }

  if (!process.env.RESEND_API_KEY) {
    return res.status(500).json({ success: false, message: "RESEND_API_KEY is missing on server" });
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

    const data = await response.json();

    if (!response.ok) {
      otpStore.delete(email);
      return res.status(500).json({
        success: false,
        message: data.message || "Failed to send OTP via Resend"
      });
    }

    return res.json({ success: true, message: "OTP sent" });
  } catch (error) {
    otpStore.delete(email);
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
    return res.status(400).json({ success: false, message: "Invalid OTP" });
  }

  otpStore.delete(email);
  return res.json({ success: true, message: "OTP verified" });
});

const PORT = process.env.PORT || 10000;
app.listen(PORT, () => {
  console.log("Server running on port " + PORT);
});
