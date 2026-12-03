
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

    // May remain null until successful payment verification
    // creates the enrollment.
    enrollment: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Enrollment",
      default: null,
      index: true,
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
    validator: function (value) {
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
    validator: function (value) {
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
  } else if (
    this.installmentNumber !== null &&
    this.installmentNumber !== undefined
  ) {
    this.invalidate(
      "installmentNumber",
      "Installment number must be null for a non-installment payment."
    );
  }
});

// ── Indexes ──────────────────────────────────────────────
paymentSchema.index({ student: 1, createdAt: -1 });
paymentSchema.index({ course: 1, status: 1 });
paymentSchema.index({ enrollment: 1, installmentNumber: 1 });
paymentSchema.index({ gateway: 1, status: 1 });
paymentSchema.index({ paidAt: -1 });
// Only one pending payment per enrollment installment.
paymentSchema.index(
  {
    enrollment: 1,
    installmentNumber: 1,
  },
  {
    unique: true,
    partialFilterExpression: {
      status: PAYMENT_STATUS.PENDING,
      isInstallment: true,
    },
  }
);

// Only one pending full-payment transaction per enrollment.
paymentSchema.index(
  {
    enrollment: 1,
  },
  {
    unique: true,
    partialFilterExpression: {
      status: PAYMENT_STATUS.PENDING,
      isInstallment: false,
    },
  }
);

// gatewayReference, idempotencyKey and invoiceId have
// unique sparse indexes through their schema declarations.

const Payment = mongoose.model("Payment", paymentSchema);

export default Payment;
