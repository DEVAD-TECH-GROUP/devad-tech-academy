import express from "express";
import { paystackWebhook } from "../../controllers/student/paymentController.js";

const router = express.Router();

// Paystack signs the raw request body, so keep the raw bytes.
router.post(
  "/",
  express.json({
    limit: "1mb",
    verify: (req, _res, buf) => {
      req.rawBody = buf;
    },
  }),
  paystackWebhook,
);

export default router;
