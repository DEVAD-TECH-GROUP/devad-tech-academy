
import mongoose from "mongoose";

const couponSchema = new mongoose.Schema(
  {
    // ── Coupon info ───────────────────────────────────
    code: {
      type: String,
      required: [true, "Coupon code is required"],
      unique: true,
      uppercase: true,
      trim: true,
    },

    description: {
      type: String,
      maxlength: [200, "Description cannot exceed 200 characters"],
      default: null,
    },

    // ── Discount ──────────────────────────────────────
    discountType: {
      type: String,
      enum: ["percentage", "fixed"],
      default: "percentage",
    },

    discountValue: {
      type: Number,
      required: [true, "Discount value is required"],
      min: 0,
    },

    maxDiscount: {
      type: Number,
      default: null,
      min: 0,
    },

    currency: {
      type: String,
      default: "NGN",
    },

    // ── Validity ──────────────────────────────────────
    validFrom: {
      type: Date,
      default: Date.now,
    },

    validUntil: {
      type: Date,
      required: [true, "Expiry date is required"],
    },

    // ── Usage limits ──────────────────────────────────
    maxUsage: {
      type: Number,
      default: null,
      min: 1,
    },

    maxUsagePerUser: {
      type: Number,
      default: 1,
      min: 1,
    },

    totalUsed: {
      type: Number,
      default: 0,
      min: 0,
    },

    // ── Restrictions ──────────────────────────────────
    applicableTo: {
      type: String,
      enum: ["all", "subscription", "course"],
      default: "all",
    },

    applicableCourses: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Course",
      },
    ],

    // Legacy subscription restriction.
    applicablePlans: [
      {
        type: String,
        enum: ["monthly", "annual"],
      },
    ],

    minimumAmount: {
      type: Number,
      default: 0,
      min: 0,
    },

    // ── Status ────────────────────────────────────────
    isActive: {
      type: Boolean,
      default: true,
    },

    // ── Created by ────────────────────────────────────
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },

    // ── Legacy user usage tracking ────────────────────
    usedBy: [
      {
        user: {
          type: mongoose.Schema.Types.ObjectId,
          ref: "User",
        },

        usedAt: {
          type: Date,
          default: Date.now,
        },
      },
    ],

    // ── Course enrollment redemptions ─────────────────
    // One redemption per enrollment, regardless of
    // how many installment payments are made.
    redemptions: [
      {
        enrollment: {
          type: mongoose.Schema.Types.ObjectId,
          ref: "Enrollment",
          required: true,
        },

        user: {
          type: mongoose.Schema.Types.ObjectId,
          ref: "User",
          required: true,
        },

        discountAmount: {
          type: Number,
          required: true,
          min: 0,
        },

        usedAt: {
          type: Date,
          default: Date.now,
        },
      },
    ],
  },
  {
    timestamps: true,
  }
);

// ── Indexes ─────────────────────────────────────────────
couponSchema.index({ code: 1 });
couponSchema.index({ isActive: 1 });
couponSchema.index({ validUntil: 1 });
couponSchema.index({ "redemptions.enrollment": 1 });
couponSchema.index({ "redemptions.user": 1 });

const Coupon = mongoose.model("Coupon", couponSchema);

export default Coupon;
