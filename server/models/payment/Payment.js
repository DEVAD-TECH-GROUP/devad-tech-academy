
import mongoose from "mongoose";
import {
  PAYMENT_STATUS,
  PAYMENT_TYPES,
} from "../../utils/constants.js";

const paymentSchema = new mongoose.Schema(
  {
    // ── References ─────────────────────────────────────
    student: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },

    course: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Course",
      default: null,
      index: true,
    },

    // A payment can exist before an enrollment is created.
    // This is assigned only after successful verification.
    enrollment: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Enrollment",
      default: null,
    },

    subscription: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Subscription",
      default: null,
    },

    coupon: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Coupon",
      default: null,
    },

    // ── Payment information ────────────────────────────
    type: {
      type: String,
      enum: Object.values(PAYMENT_TYPES),
      required: true,
    },

    // Amount before discounts, in the currency's major unit.
    // For NGN, this means naira, not kobo.
    amount: {
      type: Number,
      required: [true, "Amount is required"],
      min: [0, "Amount cannot be negative"],
    },

    currency: {
      type: String,
      default: "NGN",
      uppercase: true,
      trim: true,
    },

    discountAmount: {
      type: Number,
      default: 0,
      min: [0, "Discount cannot be negative"],
    },

    // Actual amount charged to the student, in naira for NGN.
    finalAmount: {
      type: Number,
      required: true,
      min: [0, "Final amount cannot be negative"],
    },

    // ── Installment information ────────────────────────
    isInstallment: {
      type: Boolean,
      default: false,
    },

    installmentNumber: {
      type: Number,
      default: null,
      min: 1,
      validate: {
        validator(value) {
          return (
            value === null ||
            value === undefined ||
            Number.isInteger(value)
          );
        },
        message: "Installment number must be a whole number",
      },
    },

    totalInstallments: {
      type: Number,
      default: null,
      min: 1,
      validate: {
        validator(value) {
          return (
            value === null ||
            value === undefined ||
            Number.isInteger(value)
          );
        },
        message: "Total installments must be a whole number",
      },
    },

    // ── Payment gateway ────────────────────────────────
    gateway: {
      type: String,
      enum: ["paystack", "flutterwave", "manual"],
      required: true,
    },

    gatewayReference: {
      type: String,
      unique: true,
      sparse: true,
      trim: true,
    },

    gatewayResponse: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
      select: false,
    },

    // Only set when an actual idempotency key is supplied.
    // Do not store null or empty strings.
    idempotencyKey: {
      type: String,
      unique: true,
      sparse: true,
      trim: true,
    },

    // ── Verification ───────────────────────────────────
    verifiedAt: {
      type: Date,
      default: null,
    },

    failureReason: {
      type: String,
      default: null,
      trim: true,
    },

    // ── Payment status ─────────────────────────────────
    status: {
      type: String,
      enum: Object.values(PAYMENT_STATUS),
      default: PAYMENT_STATUS.PENDING,
      index: true,
    },

    // ── Invoice ────────────────────────────────────────
    invoiceId: {
      type: String,
      unique: true,
      sparse: true,
      trim: true,
    },

    // ── Additional metadata ────────────────────────────
    metadata: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },

    // ── Successful payment timestamp ───────────────────
    paidAt: {
      type: Date,
      default: null,
    },

    // ── Refund information ─────────────────────────────
    isRefunded: {
      type: Boolean,
      default: false,
    },

    refundedAt: {
      type: Date,
      default: null,
    },

    // Total amount refunded so far, in the currency's
    // major unit (naira for NGN).
    refundAmount: {
      type: Number,
      default: 0,
      min: [0, "Refund amount cannot be negative"],
    },

    // Amount still eligible for refund.
    // Initialize to finalAmount after successful verification.
    remainingRefundableAmount: {
      type: Number,
      default: null,
      min: [0, "Remaining refundable amount cannot be negative"],
    },
  },
  {
    timestamps: true,
  }
);

// ── Schema validation ─────────────────────────────────────
paymentSchema.pre("validate", function () {
  if (this.isInstallment) {
    if (
      this.type !== PAYMENT_TYPES.COURSE ||
      !Number.isInteger(this.installmentNumber) ||
      !Number.isInteger(this.totalInstallments) ||
      this.installmentNumber < 1 ||
      this.totalInstallments < 1 ||
      this.installmentNumber > this.totalInstallments
    ) {
      this.invalidate(
        "installmentNumber",
        "A valid course installment number and total are required."
      );
    }

    return;
  }

  // Non-installment payments must not contain installment numbers.
  if (
    (this.installmentNumber !== null &&
      this.installmentNumber !== undefined) ||
    (this.totalInstallments !== null &&
      this.totalInstallments !== undefined)
  ) {
    this.invalidate(
      "installmentNumber",
      "Installment details must be null for a non-installment payment."
    );
  }
});

// ── Indexes ──────────────────────────────────────────────

// Student payment history.
paymentSchema.index({ student: 1, createdAt: -1 });

// Course payment reporting.
paymentSchema.index({ course: 1, status: 1 });

// Enrollment installment lookup.
paymentSchema.index(
  { enrollment: 1, installmentNumber: 1 },
  { name: "payment_enrollment_installment_lookup" }
);

// Gateway payment monitoring.
paymentSchema.index({ gateway: 1, status: 1 });

// Successful payment reporting.
paymentSchema.index({ paidAt: -1 });

// Only one pending course payment per student, course,
// payment type and installment number.
//
// For full payments:
// isInstallment = false, installmentNumber = null.
//
// For installment payments:
// isInstallment = true, installmentNumber = 1, 2, 3...
//
// This works even when enrollment is still null.
paymentSchema.index(
  {
    student: 1,
    course: 1,
    type: 1,
    isInstallment: 1,
    installmentNumber: 1,
  },
  {
    name: "unique_pending_course_payment",
    unique: true,
    partialFilterExpression: {
      status: PAYMENT_STATUS.PENDING,
      type: PAYMENT_TYPES.COURSE,
      course: { $type: "objectId" },
    },
  }
);

// gatewayReference, idempotencyKey and invoiceId have
// unique sparse indexes through their schema declarations.

const Payment = mongoose.model("Payment", paymentSchema);

export default Payment;

