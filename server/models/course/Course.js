import mongoose from "mongoose";

import { createSlug } from "../../utils/slugify.js";
import { COURSE_STATUS } from "../../utils/constants.js";

const courseSchema = new mongoose.Schema(
  {
    // ----------------------------------------------------------
    // BASIC INFORMATION
    // ----------------------------------------------------------
    title: {
      type: String,
      required: [true, "Course title is required"],
      trim: true,
      minlength: 5,
      maxlength: 100,
    },

    slug: {
      type: String,
      trim: true,
      index: true,
    },

    subtitle: {
      type: String,
      trim: true,
      maxlength: 200,
      default: null,
    },

    shortDescription: {
      type: String,
      trim: true,
      maxlength: 200,
      default: null,
    },

    description: {
      type: String,
      required: [true, "Course description is required"],
      trim: true,
      minlength: 20,
      maxlength: 5000,
    },

    // ----------------------------------------------------------
    // OWNERSHIP AND CLASSIFICATION
    // ----------------------------------------------------------
    instructor: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },

    category: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Category",
      required: true,
      index: true,
    },

    tags: {
      type: [String],
      default: [],
    },

    technologies: {
      type: [String],
      default: [],
    },

    thumbnail: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "CourseThumbnail",
      default: null,
    },

    previewVideo: {
      public_id: {
        type: String,
        default: null,
      },
      url: {
        type: String,
        default: null,
      },
      duration: {
        type: Number,
        min: 0,
        default: 0,
      },
    },

   level: {
  type: String,
  enum: [
    "beginner",
    "intermediate",
    "advanced",
    "beginner-intermediate",
    "beginner-advanced",
  ],
  default: "beginner",
},

    language: {
      type: String,
      trim: true,
      default: "English",
    },

    // ----------------------------------------------------------
    // COURSE STATUS AND APPROVAL
    // ----------------------------------------------------------
    status: {
      type: String,
      enum: Object.values(COURSE_STATUS),
      default: COURSE_STATUS.DRAFT,
      index: true,
    },

    approvedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },

    approvedAt: {
      type: Date,
      default: null,
    },

    rejectionReason: {
      type: String,
      trim: true,
      default: null,
    },

    publishedAt: {
      type: Date,
      default: null,
    },

    isFeatured: {
      type: Boolean,
      default: false,
      index: true,
    },

    // ----------------------------------------------------------
    // PRICING
    // All prices are stored in NGN (naira).
    // Paystack conversion to kobo happens in the payment service.
    // ----------------------------------------------------------
    price: {
      type: Number,
      min: 0,
      default: 0,
    },

    isFree: {
      type: Boolean,
      default: false,
    },

    discountPrice: {
      type: Number,
      min: 0,
      default: null,
    },

    discountExpiry: {
      type: Date,
      default: null,
    },

    // Installment amount is NOT stored.
    // It is calculated at checkout from the effective course price.
    installments: {
      enabled: {
        type: Boolean,
        default: false,
      },

      count: {
        type: Number,
        min: 0,
        default: 0,
      },

      interval: {
        type: String,
        enum: ["weekly", "monthly"],
        default: "monthly",
      },
    },

    // ----------------------------------------------------------
    // LEARNING INFORMATION
    // ----------------------------------------------------------
    prerequisites: {
      type: [String],
      default: [],
    },

    learningOutcomes: {
      type: [String],
      default: [],
    },

    // ----------------------------------------------------------
    // COURSE STATISTICS
    // ----------------------------------------------------------
    totalModules: {
      type: Number,
      min: 0,
      default: 0,
    },

    totalLessons: {
      type: Number,
      min: 0,
      default: 0,
    },

    totalProjects: {
      type: Number,
      min: 0,
      default: 0,
    },

    totalAssignments: {
      type: Number,
      min: 0,
      default: 0,
    },

    totalDuration: {
      type: Number,
      min: 0,
      default: 0,
    },

    totalStudents: {
      type: Number,
      min: 0,
      default: 0,
    },

    totalReviews: {
      type: Number,
      min: 0,
      default: 0,
    },

    averageRating: {
      type: Number,
      min: 0,
      max: 5,
      default: 0,
    },

    totalRevenue: {
      type: Number,
      min: 0,
      default: 0,
    },

    // ----------------------------------------------------------
    // COURSE SETTINGS
    // ----------------------------------------------------------
    settings: {
      enrollmentType: {
        type: String,
        enum: ["open", "invite"],
        default: "open",
      },

      hasCertificate: {
        type: Boolean,
        default: true,
      },

      hasDiscussion: {
        type: Boolean,
        default: true,
      },

      dripContent: {
        type: Boolean,
        default: false,
      },

      allowDownloads: {
        type: Boolean,
        default: true,
      },
    },

    // ----------------------------------------------------------
    // LIVE CLASSES
    // ----------------------------------------------------------
    liveClasses: {
      enabled: {
        type: Boolean,
        default: false,
      },

      frequency: {
        type: String,
        enum: [
          "once",
          "weekly",
          "twice-weekly",
          "three-times-weekly",
          "custom",
        ],
        default: "weekly",
      },

      duration: {
        type: Number,
        min: 15,
        default: 60,
      },

      platform: {
        type: String,
        enum: [
          "devad-live",
          "google-meet",
          "zoom",
          "microsoft-teams",
          "other",
        ],
        default: "devad-live",
      },

      description: {
        type: String,
        maxlength: 500,
        default: null,
      },
    },
  },
  {
    timestamps: true,
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  }
);

// ------------------------------------------------------------
// MODEL-LEVEL PRICING VALIDATION
// ------------------------------------------------------------
courseSchema.pre("validate", function () {
  const installmentEnabled = this.installments?.enabled === true;
  const installmentCount = Number(this.installments?.count ?? 0);

  if (this.isFree) {
    if (Number(this.price) !== 0) {
      this.invalidate(
        "price",
        "A free course must have a price of zero."
      );
    }

    if (this.discountPrice != null) {
      this.invalidate(
        "discountPrice",
        "A free course cannot have a discount price."
      );
    }

    if (this.discountExpiry != null) {
      this.invalidate(
        "discountExpiry",
        "A free course cannot have a discount expiry."
      );
    }

    if (installmentEnabled || installmentCount !== 0) {
      this.invalidate(
        "installments",
        "A free course cannot have an installment plan."
      );
    }

    return;
  }

  if (!Number.isFinite(Number(this.price)) || Number(this.price) <= 0) {
    this.invalidate(
      "price",
      "A paid course must have a price greater than zero."
    );
  }

  if (this.discountPrice != null) {
    if (
      !Number.isFinite(Number(this.discountPrice)) ||
      Number(this.discountPrice) <= 0 ||
      Number(this.discountPrice) >= Number(this.price)
    ) {
      this.invalidate(
        "discountPrice",
        "Discount price must be greater than zero and less than the original price."
      );
    }
  } else if (this.discountExpiry != null) {
    this.invalidate(
      "discountExpiry",
      "A discount expiry cannot be set without a discount price."
    );
  }

  if (installmentEnabled) {
    if (!Number.isInteger(installmentCount) || installmentCount < 2) {
      this.invalidate(
        "installments.count",
        "An installment plan must have at least two payments."
      );
    }
  } else if (installmentCount !== 0) {
    this.invalidate(
      "installments.count",
      "Installment count must be zero when installments are disabled."
    );
  }
});

// ------------------------------------------------------------
// SLUG GENERATION
// ------------------------------------------------------------
courseSchema.pre("save", function () {
  if (this.isModified("title")) {
    this.slug = createSlug(this.title);
  }
});

// ------------------------------------------------------------
// INDEXES
// ------------------------------------------------------------
courseSchema.index({ slug: 1 });
courseSchema.index({ instructor: 1 });
courseSchema.index({ category: 1 });
courseSchema.index({ status: 1 });
courseSchema.index({ isFeatured: 1 });
courseSchema.index({ averageRating: -1 });
courseSchema.index({ totalStudents: -1 });
courseSchema.index({ createdAt: -1 });

const Course = mongoose.model("Course", courseSchema);

export default Course;
