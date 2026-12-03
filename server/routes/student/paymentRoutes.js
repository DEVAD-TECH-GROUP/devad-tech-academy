
import express from "express";

import {
  initializeCoursePayment,
  verifyCoursePayment,
  getPaymentHistory,
  getReceipt,
} from "../../controllers/student/paymentController.js";

import authenticate from "../../middlewares/auth/authenticate.js";
import isStudent from "../../middlewares/auth/isStudent.js";
import { paymentLimiter } from "../../middlewares/security/rateLimiter.js";

const router = express.Router();

router.use(authenticate, isStudent);

// Initialize full or installment course payment
router.post(
  "/courses/:courseId/initialize",
  paymentLimiter,
  initializeCoursePayment
);

// Verify Paystack course payment
router.post(
  "/verify",
  paymentLimiter,
  verifyCoursePayment
);

// Payment history
router.get("/history", getPaymentHistory);

// Payment receipt
router.get("/receipts/:id", getReceipt);

export default router;

