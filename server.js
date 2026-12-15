 require("dotenv").config();
const express = require("express");
const nodemailer = require("nodemailer");
const cors = require("cors");
const crypto = require("crypto");

const app = express();
app.use(express.json());
app.use(cors());

const otpStore = new Map();

const transporter = nodemailer.createTransport({
  service: "gmail",
  auth: {
    user: process.env.GMAIL_USER,
    pass: process.env.GMAIL_APP_PASSWORD
  }
});

app.get("/", (req, res) => {
  res.send("SnapVibe OTP Server Running");
});

app.get("/test-otp", (req, res) => {
  res.json({ status: "ok", email: process.env.GMAIL_USER || "ok" });
});

app.post("/send-otp", async (req, res) => {
  const email = (req.body.email || "").trim().toLowerCase();
  if (!email) {
    return res.status(400).json({ success: false, message: "Email is required" });
  }

  const otp = crypto.randomInt(100000, 999999).toString();
  const expiresAt = Date.now() + 5 * 60 * 1000;
  otpStore.set(email, { otp, expiresAt });

  try {
    await transporter.sendMail({
      from: '"SnapVibe" <' + process.env.GMAIL_USER + ">",
      to: email,
      subject: "SnapVibe - Your 6-Digit OTP",
      text: "Your SnapVibe OTP is: " + otp + " (Valid for 5 minutes)"
    });

    return res.json({ success: true, message: "OTP sent" });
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
    return res.status(400).json({ success: false, message: "Invalid OTP" });
  }

  otpStore.delete(email);
  return res.json({ success: true, message: "OTP verified" });
});

const PORT = process.env.PORT || 10000;
app.listen(PORT, () => {
  console.log("Server running on port " + PORT);
});
