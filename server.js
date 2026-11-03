import "dotenv/config";
import express from "express";
import { createDecartClient } from "@decartai/sdk";

const app = express();
const PORT = 3000;

if (!process.env.DECART_API_KEY || process.env.DECART_API_KEY.includes("paste-your-key")) {
  console.error("Put your key in the .env file: DECART_API_KEY=...");
  process.exit(1);
}

const decart = createDecartClient({ apiKey: process.env.DECART_API_KEY });

// The browser asks for a short-lived token here, so your real key never leaves your computer.
app.post("/api/tokens", async (_req, res) => {
  try {
    const token = await decart.tokens.create();
    res.json(token);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: String(err?.message || err) });
  }
});

app.use(express.static("public"));

app.listen(PORT, () => console.log(`Open http://localhost:${PORT}`));
