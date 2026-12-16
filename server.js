const http = require("http");

const crypto = require("crypto");



const PORT = process.env.PORT || 10000;

const otpStore = new Map();



const getResendApiKey = () => String(process.env.RESEND_API_KEY || "").trim();



const sendJson = (res, statusCode, payload) => {

  res.writeHead(statusCode, {

    "Content-Type": "application/json",

    "Access-Control-Allow-Origin": "*",

    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",

    "Access-Control-Allow-Headers": "Content-Type, Authorization",

  });

  res.end(JSON.stringify(payload));

};



const parseBody = (req) =>

  new Promise((resolve, reject) => {

    let raw = "";

    req.on("data", (chunk) => {

      raw += chunk;

    });

    req.on("end", () => {

      if (!raw) return resolve({});

      try {

        resolve(JSON.parse(raw));

      } catch (err) {

        reject(new Error("Invalid JSON body"));

      }

    });

  });



const server = http.createServer(async (req, res) => {

  const urlPath = (req.url || "/").split("?")[0];



  if (req.method === "OPTIONS") {

    return sendJson(res, 204, {});

  }



  if (req.method === "GET" && urlPath === "/") {

    res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });

    return res.end("SnapVibe OTP Server Running");

  }



  if (req.method === "GET" && urlPath === "/test-otp") {

    return sendJson(res, 200, {

      status: "ok",

      resendConfigured: Boolean(getResendApiKey()),

      provider: "resend-https",

    });

  }



  if (req.method === "POST" && urlPath === "/send-otp") {

    try {

      const body = await parseBody(req);

      const email = String(body.email || "").trim().toLowerCase();



      if (!email || !email.includes("@")) {

        return sendJson(res, 400, {

          success: false,

          message: "Valid email is required",

        });

      }



      const apiKey = getResendApiKey();

      if (!apiKey) {

        return sendJson(res, 500, {

          success: false,

          message: "RESEND_API_KEY is missing on server",

        });

      }



      const otp = String(crypto.randomInt(100000, 999999));

      const expiresAt = Date.now() + 5 * 60 * 1000;

      otpStore.set(email, { otp, expiresAt });



      const fromAddress =

        process.env.FROM_EMAIL || "SnapVibe <onboarding@resend.dev>";



      const response = await fetch("https://api.resend.com/emails", {

        method: "POST",

        headers: {

          Authorization: "Bearer " + apiKey,

          "Content-Type": "application/json",

        },

        body: JSON.stringify({

          from: fromAddress,

          to: [email],

          subject: "Your SnapVibe Verification OTP",

          html:

            '<div style="font-family:sans-serif"><h2>SnapVibe Verification</h2><p>Your OTP code is: <b>' +

            otp +

            "</b></p><p>It is valid for 5 minutes.</p></div>",

          text: "Your SnapVibe OTP is " + otp + ". It is valid for 5 minutes.",

        }),

      });



      const data = await response.json().catch(() => ({}));



      if (!response.ok) {

        console.error("Resend API Error:", response.status, data);

        return sendJson(res, 502, {

          success: false,

          message: data.message || "Failed to send OTP via Resend API",

        });

      }



      return sendJson(res, 200, {

        success: true,

        message: "OTP sent successfully",

      });

    } catch (err) {

      console.error("Send OTP Error:", err);

      return sendJson(res, 500, {

        success: false,

        message: "Failed to send OTP",

        error: err.message,

      });

    }

  }



  if (req.method === "POST" && urlPath === "/verify-otp") {

    try {

      const body = await parseBody(req);

      const email = String(body.email || "").trim().toLowerCase();

      const otp = String(body.otp || "").trim();



      const record = otpStore.get(email);

      if (!record) {

        return sendJson(res, 400, {

          success: false,

          message: "OTP not found or expired",

        });

      }



      if (Date.now() > record.expiresAt) {

        otpStore.delete(email);

        return sendJson(res, 400, {

          success: false,

          message: "OTP has expired",

        });

      }



      if (record.otp !== otp) {

        return sendJson(res, 400, {

          success: false,

          message: "Invalid OTP",

        });

      }



      otpStore.delete(email);

      return sendJson(res, 200, {

        success: true,

        message: "OTP verified successfully",

      });

    } catch (err) {

      return sendJson(res, 400, {

        success: false,

        message: err.message || "Invalid request",

      });

    }

  }



  return sendJson(res, 404, {

    success: false,

    message: "Route not found",

  });

});



server.listen(PORT, () => {

  console.log("Server running on port " + PORT);

});
