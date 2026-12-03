
import mongoose from "mongoose";

// ============================================================
// INSTALLMENT SUBDOCUMENT
// ============================================================

const installmentSchema = new mongoose.Schema(
  {
    installmentNumber: {
      type: Number,
      required: true,
      min: 1,
    },

    amount: {
      type: Number,
      required: true,
      min: 0,
    },

    dueAt: {
      type: Date,
      default: null,
    },

    status: {
      type: String,
      enum: ["pending", "paid", "overdue", "cancelled"],
      default: "pending",
    },

    payment: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Payment",
      default: null,
    },

    paidAt: {
      type: Date,
      default: null,
    },
  },
  {
    _id: true,
  }
);

// ============================================================
// CURRICULUM SNAPSHOT SUBDOCUMENT
// ============================================================

const curriculumModuleSchema = new mongoose.Schema(
  {
    module: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Module",
      required: true,
    },

    title: {
      type: String,
      required: true,
    },

    order: {
      type: Number,
      required: true,
      default: 0,
    },

    accessStage: {
      type: Number,
      required: true,
      min: 1,
    },
  },
  {
    _id: false,
  }
);

const curriculumSnapshotSchema = new mongoose.Schema(
  {
    version: {
      type: Number,
      default: 1,
      min: 1,
    },

    capturedAt: {
      type: Date,
      default: null,
    },

    modules: {
      type: [curriculumModuleSchema],
      default: [],
    },
  },
  {
    _id: false,
  }
);

// ============================================================
// ENROLLMENT SCHEMA
// ============================================================

const enrollmentSchema = new mongoose.Schema(
  {
    // ── References ────────────────────────────────────

    student: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },

    course: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Course",
      required: true,
    },

    // ── Enrollment status ─────────────────────────────

    status: {
      type: String,
      enum: ["active", "completed", "dropped", "expired"],
      default: "active",
    },

    // ── Payment selection and status ──────────────────

    paymentMode: {
      type: String,
      enum: ["free", "full", "installments"],
      default: "full",
    },

    paymentStatus: {
      type: String,
      enum: [
        "unpaid",
        "partially_paid",
        "paid",
        "partially_refunded",
        "refunded",
      ],
      default: "unpaid",
    },

    // ── Progress ──────────────────────────────────────

    progress: {
      type: Number,
      default: 0,
      min: 0,
      max: 100,
    },

    completedLessons: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Lesson",
      },
    ],

    totalLessonsCompleted: {
      type: Number,
      default: 0,
      min: 0,
    },

    // ── Last accessed ─────────────────────────────────

    lastAccessedAt: {
      type: Date,
      default: null,
    },

    lastAccessedLesson: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Lesson",
      default: null,
    },

    // ── Completion ────────────────────────────────────

    isCompleted: {
      type: Boolean,
      default: false,
    },

    completedAt: {
      type: Date,
      default: null,
    },

    // ── Certificate ───────────────────────────────────

    certificateIssued: {
      type: Boolean,
      default: false,
    },

    certificate: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Certificate",
      default: null,
    },

    // ── Payment references ────────────────────────────

    // Backward compatibility: initial payment.
    payment: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Payment",
      default: null,
    },

    // All payments associated with this enrollment.
    payments: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Payment",
      },
    ],

    // ── Agreed financial snapshot ─────────────────────

    priceSnapshot: {
      currency: {
        type: String,
        default: "NGN",
        uppercase: true,
      },

      originalPrice: {
        type: Number,
        default: 0,
        min: 0,
      },

      courseDiscount: {
        type: Number,
        default: 0,
        min: 0,
      },

      referralDiscount: {
        type: Number,
        default: 0,
        min: 0,
      },

      couponDiscount: {
        type: Number,
        default: 0,
        min: 0,
      },

      finalPrice: {
        type: Number,
        default: 0,
        min: 0,
      },
    },

// ── Coupon snapshot ─────────────────────────────────

coupon: {
  type: mongoose.Schema.Types.ObjectId,
  ref: "Coupon",
  default: null,
},

couponCodeSnapshot: {
  type: String,
  default: null,
  uppercase: true,
  trim: true,
},

statisticsCountedAt: {
  type: Date,
  default: null,
},

    // ── Installment plan snapshot ─────────────────────

    installmentPlan: {
      enabled: {
        type: Boolean,
        default: false,
      },

      totalInstallments: {
        type: Number,
        default: 1,
        min: 1,
      },

      installmentAmount: {
        type: Number,
        default: 0,
        min: 0,
      },

      interval: {
        type: String,
        enum: ["weekly", "monthly"],
        default: "monthly",
      },

      paidInstallments: {
        type: Number,
        default: 0,
        min: 0,
      },

      paidAmount: {
        type: Number,
        default: 0,
        min: 0,
      },

      remainingAmount: {
        type: Number,
        default: 0,
        min: 0,
      },

      fullyPaidAt: {
        type: Date,
        default: null,
      },

      installments: {
        type: [installmentSchema],
        default: [],
      },
    },

    // ── Curriculum snapshot ───────────────────────────

    // Preserves module stage assignments at enrollment.
    // Later instructor changes must not alter this snapshot.
    curriculumSnapshot: {
      type: curriculumSnapshotSchema,
      default: () => ({
        version: 1,
        capturedAt: null,
        modules: [],
      }),
    },

    // ── Progressive course access ─────────────────────

    courseAccess: {
      totalStages: {
        type: Number,
        default: 1,
        min: 1,
      },

      unlockedStages: {
        type: Number,
        default: 0,
        min: 0,
      },

      unlockedPercentage: {
        type: Number,
        default: 0,
        min: 0,
        max: 100,
      },

      // Full payment bypasses installment stage restrictions.
      hasFullAccess: {
        type: Boolean,
        default: false,
      },

      accessRevoked: {
        type: Boolean,
        default: false,
      },

      accessRevokedAt: {
        type: Date,
        default: null,
      },

      accessRevocationReason: {
        type: String,
        default: null,
      },
    },

    // ── Refund policy snapshot ────────────────────────

    refundPolicy: {
      policyVersion: {
        type: String,
        default: "2026-11-v1",
      },

      refundWindowDays: {
        type: Number,
        default: 7,
        min: 0,
      },

      deadline: {
        type: Date,
        default: null,
      },

      acceptedAt: {
        type: Date,
        default: null,
      },

      accepted: {
        type: Boolean,
        default: false,
      },
    },

    // ── Refund request summary ────────────────────────

    refundStatus: {
      type: String,
      enum: [
        "none",
        "submitted",
        "under_review",
        "awaiting_information",
        "approved",
        "rejected",
        "processing",
        "refunded",
        "cancelled",
      ],
      default: "none",
    },

    refundRequestedAt: {
      type: Date,
      default: null,
    },

    // ── Time spent ────────────────────────────────────

    totalTimeSpent: {
      type: Number,
      default: 0,
      min: 0,
    },

    // ── Rating given ──────────────────────────────────

    hasReviewed: {
      type: Boolean,
      default: false,
    },

    // ── Enrollment date ───────────────────────────────

    enrolledAt: {
      type: Date,
      default: Date.now,
    },
  },
  {
    timestamps: true,
  }
);

// ============================================================
// INDEXES
// ============================================================

// Prevent duplicate enrollments.
enrollmentSchema.index(
  { student: 1, course: 1 },
  { unique: true }
);

enrollmentSchema.index({ student: 1 });
enrollmentSchema.index({ course: 1 });
enrollmentSchema.index({ status: 1 });
enrollmentSchema.index({ isCompleted: 1 });
enrollmentSchema.index({ paymentStatus: 1 });
enrollmentSchema.index({ paymentMode: 1 });
enrollmentSchema.index({ "refundPolicy.deadline": 1 });
enrollmentSchema.index({ refundStatus: 1 });
enrollmentSchema.index({ "courseAccess.accessRevoked": 1 });

// ============================================================
// MODEL
// ============================================================

const Enrollment = mongoose.model("Enrollment", enrollmentSchema);

export default Enrollment;
