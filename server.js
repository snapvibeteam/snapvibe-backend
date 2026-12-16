const http = require("http");

const crypto = require("crypto");



const PORT = process.env.PORT || 10000;

const OTP_EXPIRY_MS = 5 * 60 * 1000; // 5 minutes

const otpStore = new Map();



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



const server = http.createServer(async (req, res) => {

  if (req.method === "OPTIONS") {

    return sendJson(res, 200, { success: true });

  }



  const url = (req.url || "").split("?")[0];



  // Health & Config Check Endpoint

  if (req.method === "GET" && (url === "/" || url === "/test-otp")) {

    const apiKey = (process.env.BREVO_API_KEY || "").trim();

    const senderEmail = (process.env.GMAIL_USER || "snapvibeteam@gmail.com").trim();



    return sendJson(res, 200, {

      success: true,

      status: "SnapVibe OTP Backend is Live",

      brevoConfigured: Boolean(apiKey),

      senderEmail,

      activeOtps: otpStore.size,

    });

  }



  // Send OTP Endpoint

  if (req.method === "POST" && url === "/send-otp") {

    try {

      const body = await parseJsonBody(req);

      const email = String(body.email || "").trim().toLowerCase();



      if (!email || !email.includes("@")) {

        return sendJson(res, 400, {

          success: false,

          message: "Valid email address is required",

        });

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



  // Verify OTP Endpoint

  if (req.method === "POST" && url === "/verify-otp") {

    try {

      const body = await parseJsonBody(req);

      const email = String(body.email || "").trim().toLowerCase();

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



      otpStore.delete(email);

      return sendJson(res, 200, {

        success: true,

        message: "OTP verified successfully",

      });

    } catch (err) {

      console.error("Verify OTP Catch Error:", err);

      return sendJson(res, 502, {

        success: false,

        message: `502 Reason: ${err?.message || "Unexpected verification server error"}`,

      });

    }

  }



  return sendJson(res, 404, {

    success: false,

    message: `Route not found: ${req.method} ${url}`,

  });

});



server.listen(PORT, () => {

  console.log(`SnapVibe OTP server running on port ${PORT}`);

});
